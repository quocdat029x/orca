import { collectLegacyDaemonChildren, type LegacyProcessRow } from './legacy-daemon-children'
import type {
  LegacyDaemonConnection,
  LegacyDaemonConnector,
  LegacyDaemonEndpoint
} from './legacy-daemon-connection'
import {
  emptyReport,
  isCollected,
  toRelayObservations,
  type LegacyDaemonReapOutcome,
  type LegacyDaemonReport,
  type LegacyDaemonRetiredEvent
} from './legacy-daemon-reap-report'
import type { LegacyDaemonSnapshot, LegacyDaemonVerdict } from './legacy-daemon-reap-types'
import { createLegacyRelayQuietTracker, decideLegacyDaemon } from './legacy-daemon-reap-verdict'

export type {
  LegacyDaemonChildReport,
  LegacyDaemonReapOutcome,
  LegacyDaemonReapStatus,
  LegacyDaemonReport,
  LegacyDaemonRetiredEvent
} from './legacy-daemon-reap-report'

/** The first daemon protocol that owns chat agents; older ones hold terminals alone. */
const PROVIDER_RELAY_PROTOCOL_VERSION = 63

export type LegacyDaemonReaperDeps = {
  discover(): Promise<LegacyDaemonEndpoint[]>
  connect: LegacyDaemonConnector
  readProcessRows(): Promise<LegacyProcessRow[] | null>
  isEndpointGone(endpoint: LegacyDaemonEndpoint): Promise<boolean>
  now(): number
  quietMs: number
  settle: { pollMs: number; timeoutMs: number }
  onRetired?(event: LegacyDaemonRetiredEvent): void
}

export type LegacyDaemonReaper = {
  /** Reads every older daemon and says what a reap would do; changes nothing. */
  survey(options?: { quietMs?: number }): Promise<LegacyDaemonReport[]>
  /** Stops each older daemon whose agents are all idle, and reports what it did to each. */
  reap(options?: { quietMs?: number }): Promise<LegacyDaemonReapOutcome[]>
}

type Observation = {
  endpoint: LegacyDaemonEndpoint
  connection: LegacyDaemonConnection
  identity: { pid: number; startedAtMs: number; launchNonce: string }
  snapshot: LegacyDaemonSnapshot
  verdict: LegacyDaemonVerdict
  report: LegacyDaemonReport
}

type Unreachable = { endpoint: LegacyDaemonEndpoint; report: LegacyDaemonReport }

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Surveys and stops older-generation terminal daemons through their own RPCs, never by pid. */
export function createLegacyDaemonReaper(deps: LegacyDaemonReaperDeps): LegacyDaemonReaper {
  const tracker = createLegacyRelayQuietTracker()
  let queue: Promise<unknown> = Promise.resolve()

  function serialize<T>(run: () => Promise<T>): Promise<T> {
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }

  async function observe(
    endpoint: LegacyDaemonEndpoint,
    quietMs: number
  ): Promise<Observation | Unreachable> {
    let connection: LegacyDaemonConnection
    try {
      connection = await deps.connect(endpoint)
    } catch {
      return { endpoint, report: emptyReport(endpoint, 'the daemon did not answer') }
    }
    try {
      const identity = connection.getIdentity()
      if (!identity) {
        connection.disconnect()
        return { endpoint, report: emptyReport(endpoint, 'the daemon identity is unknown') }
      }
      const sessions = await connection.listSessions()
      const hasRelays = endpoint.protocolVersion >= PROVIDER_RELAY_PROTOCOL_VERSION
      const listed = hasRelays ? (await connection.listRelays()).relays : []
      const held = listed.filter((relay) => relay.exit === null || !isCollected(relay)).length
      const liveRelays = hasRelays ? (sessions.liveRelays ?? 0) : 0
      const relays = toRelayObservations(listed)
      const snapshot = tracker.observe(
        {
          protocolVersion: endpoint.protocolVersion,
          pid: identity.pid,
          startedAtMs: identity.startedAtMs,
          livePtyCount: sessions.sessions.filter((session) => session.isAlive).length,
          isRelayListComplete: held >= liveRelays,
          relays
        },
        deps.now()
      )
      const verdict = decideLegacyDaemon(snapshot, quietMs)
      const rows = await deps.readProcessRows()
      const children = rows ? collectLegacyDaemonChildren(identity.pid, rows) : []
      return {
        endpoint,
        connection,
        identity,
        snapshot,
        verdict,
        report: {
          protocolVersion: endpoint.protocolVersion,
          socketPath: endpoint.socketPath,
          pid: identity.pid,
          startedAtMs: identity.startedAtMs,
          ageMs: Math.max(0, deps.now() - identity.startedAtMs),
          livePtyCount: snapshot.livePtyCount,
          relayCount: snapshot.relays.length,
          runningRelayCount: snapshot.relays.filter((relay) => relay.isRunning).length,
          children: children.map((child) => ({
            pid: child.pid,
            command: child.command,
            elapsedSeconds: child.elapsedSeconds
          })),
          verdict
        }
      }
    } catch {
      connection.disconnect()
      return { endpoint, report: emptyReport(endpoint, 'the daemon could not be read') }
    }
  }

  function isObservation(value: Observation | Unreachable): value is Observation {
    return 'connection' in value
  }

  async function waitUntil(isDone: () => Promise<boolean>): Promise<boolean> {
    const startedAt = Date.now()
    while (Date.now() - startedAt <= deps.settle.timeoutMs) {
      if (await isDone()) {
        return true
      }
      await sleep(deps.settle.pollMs)
    }
    return isDone()
  }

  async function stopDaemon(first: Observation, quietMs: number): Promise<LegacyDaemonReapOutcome> {
    const { endpoint, connection, identity } = first
    const base = { protocolVersion: endpoint.protocolVersion, pid: identity.pid }
    const kept = (reason: string, closedRelayCount = 0): LegacyDaemonReapOutcome => ({
      ...base,
      status: 'kept',
      reason,
      closedRelayCount,
      survivingChildPids: []
    })
    try {
      const again = await observe(endpoint, quietMs)
      if (!isObservation(again)) {
        return kept('the daemon stopped answering before the stop')
      }
      try {
        if (
          again.identity.pid !== identity.pid ||
          again.identity.startedAtMs !== identity.startedAtMs
        ) {
          return kept('the endpoint now answers from a different daemon start')
        }
        if (again.verdict.action !== 'stop') {
          return again.verdict.action === 'wait'
            ? { ...base, status: 'waiting', closedRelayCount: 0, survivingChildPids: [] }
            : kept(again.verdict.reason)
        }
        const childPids = again.report.children.map((child) => child.pid)
        let closed = 0
        for (const relay of again.snapshot.relays) {
          if (!(await connection.closeRelay(relay.relayId))) {
            return kept('a relay would not close', closed)
          }
          closed += 1
        }
        const sessions = await connection.listSessions()
        const left =
          endpoint.protocolVersion >= PROVIDER_RELAY_PROTOCOL_VERSION
            ? (await connection.listRelays()).relays.filter((relay) => relay.exit === null)
            : []
        if (left.length > 0 || sessions.sessions.some((session) => session.isAlive)) {
          return kept('work appeared in the daemon while it was being stopped', closed)
        }
        if (!(await connection.shutdownIfIdle())) {
          return kept('the daemon refused to retire', closed)
        }
        const isGone = await waitUntil(() => deps.isEndpointGone(endpoint))
        const survivors = await waitForChildrenGone(childPids)
        deps.onRetired?.({
          ...base,
          startedAtMs: identity.startedAtMs,
          launchNonce: identity.launchNonce
        })
        return {
          ...base,
          status: isGone ? 'stopped' : 'retiring',
          closedRelayCount: closed,
          survivingChildPids: survivors
        }
      } finally {
        again.connection.disconnect()
      }
    } finally {
      connection.disconnect()
    }
  }

  async function waitForChildrenGone(pids: number[]): Promise<number[]> {
    if (pids.length === 0) {
      return []
    }
    let remaining = pids
    await waitUntil(async () => {
      const rows = await deps.readProcessRows()
      if (!rows) {
        remaining = []
        return true
      }
      const alive = new Set(rows.map((row) => row.pid))
      remaining = pids.filter((pid) => alive.has(pid))
      return remaining.length === 0
    })
    return remaining
  }

  return {
    survey(options) {
      return serialize(async () => {
        const quietMs = options?.quietMs ?? deps.quietMs
        const reports: LegacyDaemonReport[] = []
        for (const endpoint of await deps.discover()) {
          const seen = await observe(endpoint, quietMs)
          if (isObservation(seen)) {
            seen.connection.disconnect()
          }
          reports.push(seen.report)
        }
        return reports
      })
    },
    reap(options) {
      return serialize(async () => {
        const quietMs = options?.quietMs ?? deps.quietMs
        const outcomes: LegacyDaemonReapOutcome[] = []
        for (const endpoint of await deps.discover()) {
          const seen = await observe(endpoint, quietMs)
          const base = {
            protocolVersion: endpoint.protocolVersion,
            pid: seen.report.pid,
            closedRelayCount: 0,
            survivingChildPids: []
          }
          if (!isObservation(seen)) {
            outcomes.push({ ...base, status: 'kept', reason: 'the daemon did not answer' })
          } else if (seen.verdict.action === 'keep') {
            seen.connection.disconnect()
            outcomes.push({ ...base, status: 'kept', reason: seen.verdict.reason })
          } else if (seen.verdict.action === 'wait') {
            seen.connection.disconnect()
            outcomes.push({ ...base, status: 'waiting' })
          } else {
            outcomes.push(await stopDaemon(seen, quietMs))
          }
        }
        return outcomes
      })
    }
  }
}

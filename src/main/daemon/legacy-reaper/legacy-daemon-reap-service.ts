import { settleRetiredProviderRelayStart } from '../../provider-relay/provider-relay-ownership'
import { invalidateProviderRelayInstanceListing } from '../../provider-relay/provider-relay-instance-listing'
import { relayRuntimeDirFor } from '../endpoint/publication/daemon-runtime-dir'
import { probeDaemonSocket } from '../launch/daemon-launch-paths'
import { discoverLegacyDaemonEndpoints } from '../providers/routing/daemon-legacy-adapters'
import { readLegacyProcessRows } from './legacy-daemon-children'
import { createLegacyDaemonClientConnector } from './legacy-daemon-client-connector'
import {
  createLegacyDaemonReapScheduler,
  type LegacyDaemonReapScheduler
} from './legacy-daemon-reap-scheduler'
import {
  createLegacyDaemonReaper,
  type LegacyDaemonReapOutcome,
  type LegacyDaemonReaper,
  type LegacyDaemonRetiredEvent
} from './legacy-daemon-reaper'

/** How long a relay must sit detached, with no new output, before its daemon may be stopped. */
export const LEGACY_REAP_QUIET_MS = 15 * 60_000

const SETTLE = { pollMs: 100, timeoutMs: 10_000 }

let reaper: LegacyDaemonReaper | null = null
let scheduler: LegacyDaemonReapScheduler | null = null

/** Drops the host's relay records for a daemon start that no longer exists. */
export function forgetRetiredLegacyDaemon(event: LegacyDaemonRetiredEvent): void {
  settleRetiredProviderRelayStart(event.launchNonce)
  invalidateProviderRelayInstanceListing(event.launchNonce)
}

/** One log line for a pass that stopped daemons, or null when it stopped none. */
export function describeLegacyReapPass(
  outcomes: readonly LegacyDaemonReapOutcome[]
): string | null {
  const acted = outcomes.filter(
    (outcome) => outcome.status === 'stopped' || outcome.status === 'retiring'
  )
  if (acted.length === 0) {
    return null
  }
  const parts = acted.map((outcome) => {
    const survivors = outcome.survivingChildPids.length
    const detail = [
      `${outcome.closedRelayCount} agents closed`,
      ...(survivors > 0 ? [`${survivors} child still running`] : [])
    ].join(', ')
    const retiring = outcome.status === 'retiring' ? ' retiring' : ''
    return `v${outcome.protocolVersion} pid ${outcome.pid}${retiring} (${detail})`
  })
  return `[legacy-daemon-reaper] stopped idle older daemons: ${parts.join('; ')}`
}

/** Builds a reaper over the terminal daemons and the relay-only daemons of one runtime dir. */
export function createLegacyDaemonReaperForRuntimeDir(runtimeDir: string): LegacyDaemonReaper {
  return createLegacyDaemonReaper({
    discover: async () => [
      ...(await discoverLegacyDaemonEndpoints(runtimeDir)),
      ...(await discoverLegacyDaemonEndpoints(relayRuntimeDirFor(runtimeDir)))
    ],
    connect: createLegacyDaemonClientConnector(),
    readProcessRows: readLegacyProcessRows,
    isEndpointGone: async (endpoint) => !(await probeDaemonSocket(endpoint.socketPath)),
    now: Date.now,
    quietMs: LEGACY_REAP_QUIET_MS,
    settle: SETTLE,
    onRetired: forgetRetiredLegacyDaemon
  })
}

/** The reaper of the running host, or null before it started or after it stopped. */
export function getLegacyDaemonReaper(): LegacyDaemonReaper | null {
  return reaper
}

/** Starts reaping older daemons shortly after startup and on a timer; repeated starts do nothing. */
export function startLegacyDaemonReaping(runtimeDir: string): void {
  if (reaper) {
    return
  }
  const created = createLegacyDaemonReaperForRuntimeDir(runtimeDir)
  reaper = created
  scheduler = createLegacyDaemonReapScheduler({
    reap: () => created.reap(),
    onPass: (outcomes) => {
      const line = describeLegacyReapPass(outcomes)
      if (line) {
        console.warn(line)
      }
    },
    onError: (error) => console.warn('[legacy-daemon-reaper] pass failed:', error)
  })
  scheduler.start()
}

export function stopLegacyDaemonReaping(): void {
  scheduler?.stop()
  scheduler = null
  reaper = null
}

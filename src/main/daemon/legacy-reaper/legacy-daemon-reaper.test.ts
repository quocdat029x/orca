import { spawn, type ChildProcess } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import type { ListSessionsResult } from '../protocol/daemon-rpc-contract'
import type {
  ProviderRelayInfo,
  ProviderRelayListResult
} from '../protocol/daemon-provider-relay-protocol'
import type { LegacyDaemonConnection, LegacyDaemonEndpoint } from './legacy-daemon-connection'
import { readLegacyProcessRows } from './legacy-daemon-children'
import { createLegacyDaemonReaper, type LegacyDaemonRetiredEvent } from './legacy-daemon-reaper'

const QUIET_MS = 15 * 60_000
const sleepers: ChildProcess[] = []

function spawnSleeper(): ChildProcess {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' })
  sleepers.push(child)
  return child
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

type FakeRelay = {
  info: ProviderRelayInfo
  agent: ChildProcess
}

/** In-memory stand-in for an older daemon; its agents are real sleeper processes of this test. */
class FakeLegacyDaemon implements LegacyDaemonConnection {
  readonly relays: FakeRelay[] = []
  livePtys = 0
  isStopped = false
  closeRefused = false
  closeCalls = 0
  shutdownCalls = 0
  attachAtListCall = 0
  restartAtListCall = 0
  listCalls = 0
  pid = process.pid
  startedAtMs = 1_000
  launchNonce = 'nonce-fake'
  constructor(readonly endpoint: LegacyDaemonEndpoint) {}

  addRelay(overrides: Partial<ProviderRelayInfo> = {}): FakeRelay {
    const agent = spawnSleeper()
    const index = this.relays.length + 1
    const relay: FakeRelay = {
      agent,
      info: {
        relayId: `relay-${this.endpoint.protocolVersion}-${index}`,
        chatKey: `chat-${index}`,
        agent: 'omp',
        pid: agent.pid ?? null,
        spawnedAtMs: 1_000,
        attached: false,
        exit: null,
        nextSeq: 11,
        ackedSeq: 10,
        pendingCount: 0,
        ...overrides
      }
    }
    this.relays.push(relay)
    return relay
  }

  getIdentity(): { pid: number; startedAtMs: number; launchNonce: string } {
    return { pid: this.pid, startedAtMs: this.startedAtMs, launchNonce: this.launchNonce }
  }

  async listSessions(): Promise<ListSessionsResult> {
    const running = this.relays.filter((relay) => relay.info.exit === null).length
    return {
      sessions: Array.from({ length: this.livePtys }, (_, index) => ({
        sessionId: `pty-${index}`,
        isAlive: true
      })) as ListSessionsResult['sessions'],
      liveRelays: this.relays.length,
      runningRelays: running
    }
  }

  async listRelays(): Promise<ProviderRelayListResult> {
    this.listCalls += 1
    if (this.listCalls === this.restartAtListCall) {
      this.startedAtMs = 5_000_000
    }
    if (this.listCalls === this.attachAtListCall) {
      for (const relay of this.relays) {
        relay.info.attached = true
      }
    }
    return { relays: this.relays.map((relay) => ({ ...relay.info })) }
  }

  async closeRelay(relayId: string): Promise<boolean> {
    this.closeCalls += 1
    const index = this.relays.findIndex((relay) => relay.info.relayId === relayId)
    if (index === -1 || this.closeRefused) {
      return false
    }
    this.relays[index].agent.kill('SIGKILL')
    await new Promise((resolve) => this.relays[index].agent.once('exit', resolve))
    this.relays.splice(index, 1)
    return true
  }

  async shutdownIfIdle(): Promise<boolean> {
    this.shutdownCalls += 1
    if (this.livePtys > 0 || this.relays.length > 0) {
      return false
    }
    this.isStopped = true
    return true
  }

  disconnect(): void {}
}

function endpoint(protocolVersion: number): LegacyDaemonEndpoint {
  return {
    protocolVersion,
    socketPath: `/tmp/fake-daemon-v${protocolVersion}.sock`,
    tokenPath: `/tmp/fake-daemon-v${protocolVersion}.token`,
    pidPath: `/tmp/fake-daemon-v${protocolVersion}.pid`
  }
}

function setup(daemons: FakeLegacyDaemon[], clock = { now: 10_000_000 }) {
  const retired: LegacyDaemonRetiredEvent[] = []
  const reaper = createLegacyDaemonReaper({
    discover: async () => daemons.filter((d) => !d.isStopped).map((d) => d.endpoint),
    connect: async (target) => {
      const daemon = daemons.find((d) => d.endpoint.socketPath === target.socketPath)
      if (!daemon || daemon.isStopped) {
        throw new Error('unreachable')
      }
      return daemon
    },
    readProcessRows: readLegacyProcessRows,
    isEndpointGone: async (target) =>
      daemons.find((d) => d.endpoint.socketPath === target.socketPath)?.isStopped ?? true,
    now: () => clock.now,
    quietMs: QUIET_MS,
    settle: { pollMs: 5, timeoutMs: 500 },
    onRetired: (event) => retired.push(event)
  })
  return { reaper, clock, retired }
}

afterEach(() => {
  for (const child of sleepers.splice(0)) {
    child.kill('SIGKILL')
  }
})

describe('legacy daemon reaper survey', () => {
  it('reports each older daemon with pid, age, protocol and the agent processes under it', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    const relay = daemon.addRelay()
    const { reaper } = setup([daemon])

    const [report] = await reaper.survey()

    expect(report).toMatchObject({
      protocolVersion: 65,
      pid: process.pid,
      livePtyCount: 0,
      relayCount: 1,
      runningRelayCount: 1
    })
    expect(report.ageMs).toBe(10_000_000 - 1_000)
    expect(report.children.map((child) => child.pid)).toContain(relay.agent.pid)
  })

  it('says wait while the agents have not been quiet for the whole window', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    daemon.addRelay()
    const { reaper } = setup([daemon])

    const [report] = await reaper.survey()

    expect(report.verdict).toEqual({ action: 'wait', waitMs: QUIET_MS })
  })

  it('says stop once the quiet window has passed, without touching anything', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    const relay = daemon.addRelay()
    const { reaper, clock } = setup([daemon])
    await reaper.survey()
    clock.now += QUIET_MS

    const [report] = await reaper.survey()

    expect(report.verdict).toEqual({ action: 'stop' })
    expect(daemon.closeCalls).toBe(0)
    expect(daemon.shutdownCalls).toBe(0)
    expect(isAlive(relay.agent.pid!)).toBe(true)
  })

  it('reports an unreachable daemon as kept instead of throwing', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(66))
    const failing = createLegacyDaemonReaper({
      discover: async () => [daemon.endpoint],
      connect: async () => {
        throw new Error('connection refused')
      },
      readProcessRows: readLegacyProcessRows,
      isEndpointGone: async () => false,
      now: () => 1,
      quietMs: QUIET_MS,
      settle: { pollMs: 5, timeoutMs: 50 }
    })

    const [report] = await failing.survey()

    expect(report.verdict).toEqual({ action: 'keep', reason: 'the daemon did not answer' })
  })
})

describe('legacy daemon reaper reap', () => {
  it('stops a quiet daemon together with every agent process it left behind', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    const relays = [daemon.addRelay(), daemon.addRelay(), daemon.addRelay()]
    const { reaper, clock } = setup([daemon])
    await reaper.survey()
    clock.now += QUIET_MS

    const [outcome] = await reaper.reap()

    expect(outcome).toMatchObject({ protocolVersion: 65, status: 'stopped', closedRelayCount: 3 })
    expect(daemon.isStopped).toBe(true)
    for (const relay of relays) {
      expect(isAlive(relay.agent.pid!)).toBe(false)
    }
    expect(outcome.survivingChildPids).toEqual([])
  })

  it("tells the host which daemon start retired so it can drop that start's relay records", async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    daemon.addRelay()
    const { reaper, retired } = setup([daemon])

    await reaper.reap({ quietMs: 0 })

    expect(retired).toEqual([
      { protocolVersion: 65, pid: process.pid, startedAtMs: 1_000, launchNonce: 'nonce-fake' }
    ])
  })

  it('does not report a daemon that stayed up as retired', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    daemon.addRelay({ attached: true })
    const { reaper, retired } = setup([daemon])

    await reaper.reap({ quietMs: 0 })

    expect(retired).toEqual([])
  })

  it('leaves a daemon with a live agent turn alone and its agents running', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    const busy = daemon.addRelay({ attached: true })
    const idle = daemon.addRelay()
    const { reaper, clock } = setup([daemon])
    await reaper.survey()
    clock.now += QUIET_MS

    const [outcome] = await reaper.reap()

    expect(outcome.status).toBe('kept')
    expect(daemon.closeCalls).toBe(0)
    expect(daemon.shutdownCalls).toBe(0)
    expect(isAlive(busy.agent.pid!)).toBe(true)
    expect(isAlive(idle.agent.pid!)).toBe(true)
  })

  it('leaves a daemon with a live terminal session alone', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    const relay = daemon.addRelay()
    daemon.livePtys = 1
    const { reaper, clock } = setup([daemon])
    await reaper.survey()
    clock.now += QUIET_MS

    const [outcome] = await reaper.reap()

    expect(outcome.status).toBe('kept')
    expect(isAlive(relay.agent.pid!)).toBe(true)
  })

  it('waits, then stops on a later pass once the agents were quiet long enough', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    const relay = daemon.addRelay()
    const { reaper, clock } = setup([daemon])

    const [first] = await reaper.reap()
    expect(first.status).toBe('waiting')
    expect(isAlive(relay.agent.pid!)).toBe(true)

    clock.now += QUIET_MS
    const [second] = await reaper.reap()
    expect(second.status).toBe('stopped')
    expect(isAlive(relay.agent.pid!)).toBe(false)
  })

  it('stops at once when told the quiet window is zero', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    daemon.addRelay()
    const { reaper } = setup([daemon])

    const [outcome] = await reaper.reap({ quietMs: 0 })

    expect(outcome.status).toBe('stopped')
  })

  it('does not stop a daemon whose agent was attached after the first look of the pass', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    const relay = daemon.addRelay()
    const { reaper, clock } = setup([daemon])
    await reaper.survey()
    clock.now += QUIET_MS
    daemon.attachAtListCall = 3

    const [outcome] = await reaper.reap()

    expect(outcome.status).toBe('kept')
    expect(daemon.closeCalls).toBe(0)
    expect(isAlive(relay.agent.pid!)).toBe(true)
  })

  it('does not shut the daemon down when an agent refuses to close', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    const relay = daemon.addRelay()
    daemon.closeRefused = true
    const { reaper } = setup([daemon])

    const [outcome] = await reaper.reap({ quietMs: 0 })

    expect(outcome.status).toBe('kept')
    expect(daemon.shutdownCalls).toBe(0)
    expect(isAlive(relay.agent.pid!)).toBe(true)
  })

  it('refuses to act when the endpoint answers from a different daemon start mid-pass', async () => {
    const daemon = new FakeLegacyDaemon(endpoint(65))
    const relay = daemon.addRelay()
    const { reaper, clock } = setup([daemon])
    await reaper.survey()
    clock.now += QUIET_MS
    daemon.restartAtListCall = 2

    const [outcome] = await reaper.reap()

    expect(outcome.status).toBe('kept')
    expect(daemon.closeCalls).toBe(0)
    expect(isAlive(relay.agent.pid!)).toBe(true)
  })

  it('handles several daemons independently', async () => {
    const quiet = new FakeLegacyDaemon(endpoint(65))
    const busy = new FakeLegacyDaemon(endpoint(66))
    const quietRelay = quiet.addRelay()
    const busyRelay = busy.addRelay({ pendingCount: 2 })
    const { reaper } = setup([quiet, busy])

    const outcomes = await reaper.reap({ quietMs: 0 })

    expect(outcomes.map((outcome) => [outcome.protocolVersion, outcome.status])).toEqual([
      [65, 'stopped'],
      [66, 'kept']
    ])
    expect(isAlive(quietRelay.agent.pid!)).toBe(false)
    expect(isAlive(busyRelay.agent.pid!)).toBe(true)
  })
})

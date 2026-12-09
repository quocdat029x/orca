import { describe, expect, it } from 'vitest'
import { createLegacyRelayQuietTracker, decideLegacyDaemon } from './legacy-daemon-reap-verdict'
import type { LegacyDaemonSnapshot, LegacyRelayObservation } from './legacy-daemon-reap-types'

const QUIET_MS = 15 * 60_000

function relay(overrides: Partial<LegacyRelayObservation> = {}): LegacyRelayObservation {
  return {
    relayId: 'relay-1',
    chatKey: 'chat-1',
    pid: 4101,
    attached: false,
    pendingCount: 0,
    nextSeq: 11,
    ackedSeq: 10,
    isRunning: true,
    hasUnprovenClose: false,
    quietMs: QUIET_MS,
    ...overrides
  }
}

function snapshot(overrides: Partial<LegacyDaemonSnapshot> = {}): LegacyDaemonSnapshot {
  return {
    protocolVersion: 65,
    pid: 12993,
    startedAtMs: 1_000,
    livePtyCount: 0,
    isRelayListComplete: true,
    relays: [relay()],
    ...overrides
  }
}

describe('decideLegacyDaemon', () => {
  it('stops a daemon whose agents are all detached, fully collected and quiet long enough', () => {
    expect(decideLegacyDaemon(snapshot(), QUIET_MS)).toEqual({ action: 'stop' })
  })

  it('stops a daemon that holds no relays and no PTYs', () => {
    expect(decideLegacyDaemon(snapshot({ relays: [] }), QUIET_MS)).toEqual({ action: 'stop' })
  })

  it('keeps a daemon that still owns a live PTY session', () => {
    const verdict = decideLegacyDaemon(snapshot({ livePtyCount: 1 }), QUIET_MS)
    expect(verdict.action).toBe('keep')
  })

  it('keeps a daemon whose relay listing may be incomplete', () => {
    const verdict = decideLegacyDaemon(snapshot({ isRelayListComplete: false }), QUIET_MS)
    expect(verdict.action).toBe('keep')
  })

  it.each([
    ['attached to an app', { attached: true }],
    ['holding a pending agent request', { pendingCount: 1 }],
    ['holding output no app collected', { ackedSeq: 4 }],
    ['finished with output not collected', { isRunning: false, ackedSeq: 4 }],
    ['with a close that could not prove its tree exited', { hasUnprovenClose: true }]
  ])('keeps a daemon with a relay %s', (_label, overrides) => {
    const verdict = decideLegacyDaemon(snapshot({ relays: [relay(overrides)] }), QUIET_MS)
    expect(verdict.action).toBe('keep')
  })

  it('waits until every running relay has been quiet for the whole window', () => {
    const verdict = decideLegacyDaemon(
      snapshot({ relays: [relay(), relay({ relayId: 'relay-2', quietMs: 60_000 })] }),
      QUIET_MS
    )
    expect(verdict).toEqual({ action: 'wait', waitMs: QUIET_MS - 60_000 })
  })

  it('does not wait on a finished, fully collected relay', () => {
    const verdict = decideLegacyDaemon(
      snapshot({ relays: [relay({ isRunning: false, quietMs: 0 })] }),
      QUIET_MS
    )
    expect(verdict).toEqual({ action: 'stop' })
  })

  it('lets a live PTY outrank a wait', () => {
    const verdict = decideLegacyDaemon(
      snapshot({ livePtyCount: 2, relays: [relay({ quietMs: 0 })] }),
      QUIET_MS
    )
    expect(verdict.action).toBe('keep')
  })
})

describe('createLegacyRelayQuietTracker', () => {
  it('starts a relay at zero quiet time and grows it while its sequence holds still', () => {
    const tracker = createLegacyRelayQuietTracker()
    const first = tracker.observe(snapshot({ relays: [relay({ quietMs: 0 })] }), 1_000)
    const later = tracker.observe(snapshot({ relays: [relay({ quietMs: 0 })] }), 61_000)
    expect(first.relays[0]?.quietMs).toBe(0)
    expect(later.relays[0]?.quietMs).toBe(60_000)
  })

  it('resets quiet time when the relay produced a new line', () => {
    const tracker = createLegacyRelayQuietTracker()
    tracker.observe(snapshot({ relays: [relay({ nextSeq: 11 })] }), 1_000)
    const advanced = tracker.observe(snapshot({ relays: [relay({ nextSeq: 12 })] }), 61_000)
    expect(advanced.relays[0]?.quietMs).toBe(0)
  })

  it('counts quiet time from the last moment an app was attached', () => {
    const tracker = createLegacyRelayQuietTracker()
    tracker.observe(snapshot(), 1_000)
    tracker.observe(snapshot({ relays: [relay({ attached: true })] }), 31_000)
    const detached = tracker.observe(snapshot(), 61_000)
    expect(detached.relays[0]?.quietMs).toBe(30_000)
  })

  it('keeps another daemon start of the same protocol untouched', () => {
    const tracker = createLegacyRelayQuietTracker()
    tracker.observe(snapshot({ pid: 1 }), 1_000)
    tracker.observe(snapshot({ pid: 2, relays: [] }), 31_000)
    const first = tracker.observe(snapshot({ pid: 1 }), 61_000)
    expect(first.relays[0]?.quietMs).toBe(60_000)
  })

  it('does not carry quiet time across a daemon restart under the same protocol', () => {
    const tracker = createLegacyRelayQuietTracker()
    tracker.observe(snapshot({ pid: 1, startedAtMs: 1_000 }), 1_000)
    const restarted = tracker.observe(snapshot({ pid: 2, startedAtMs: 90_000 }), 100_000)
    expect(restarted.relays[0]?.quietMs).toBe(0)
  })

  it('forgets relays that disappeared so a reused id starts fresh', () => {
    const tracker = createLegacyRelayQuietTracker()
    tracker.observe(snapshot(), 1_000)
    tracker.observe(snapshot({ relays: [] }), 31_000)
    const reused = tracker.observe(snapshot(), 61_000)
    expect(reused.relays[0]?.quietMs).toBe(0)
  })
})

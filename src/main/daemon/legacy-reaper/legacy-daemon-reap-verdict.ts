import type {
  LegacyDaemonSnapshot,
  LegacyDaemonVerdict,
  LegacyRelayObservation
} from './legacy-daemon-reap-types'

function describeBusyRelay(relay: LegacyRelayObservation): string | null {
  if (relay.hasUnprovenClose) {
    return 'a relay close could not prove its process tree exited'
  }
  if (relay.attached) {
    return 'a relay is attached to an app'
  }
  if (relay.pendingCount > 0) {
    return 'a relay holds a pending agent request'
  }
  if (relay.ackedSeq < relay.nextSeq - 1) {
    return 'a relay holds output no app collected'
  }
  return null
}

/** Decides one older daemon: stop it now, wait for its agents to stay quiet, or leave it alone. */
export function decideLegacyDaemon(
  snapshot: LegacyDaemonSnapshot,
  quietMs: number
): LegacyDaemonVerdict {
  if (!snapshot.isRelayListComplete) {
    return { action: 'keep', reason: 'the relay listing may be incomplete' }
  }
  if (snapshot.livePtyCount > 0) {
    return { action: 'keep', reason: 'a live terminal session is open' }
  }
  for (const relay of snapshot.relays) {
    const reason = describeBusyRelay(relay)
    if (reason !== null) {
      return { action: 'keep', reason }
    }
  }
  const stillQuieting = snapshot.relays
    .filter((relay) => relay.isRunning && relay.quietMs < quietMs)
    .map((relay) => quietMs - relay.quietMs)
  if (stillQuieting.length > 0) {
    return { action: 'wait', waitMs: Math.max(...stillQuieting) }
  }
  return { action: 'stop' }
}

type QuietRecord = { nextSeq: number; sinceMs: number }

export type LegacyRelayQuietTracker = {
  /** Returns the snapshot with each relay's `quietMs` filled from what earlier passes saw. */
  observe(snapshot: LegacyDaemonSnapshot, nowMs: number): LegacyDaemonSnapshot
}

/** Remembers, per daemon start and relay, when a relay was last attached or produced a line. */
export function createLegacyRelayQuietTracker(): LegacyRelayQuietTracker {
  const records = new Map<string, QuietRecord>()
  return {
    observe(snapshot, nowMs) {
      const prefix = `${snapshot.protocolVersion}:${snapshot.pid}:${snapshot.startedAtMs}:`
      const seen = new Set<string>()
      const relays = snapshot.relays.map((relay) => {
        const key = `${prefix}${relay.relayId}`
        seen.add(key)
        const previous = records.get(key)
        const isChanged = !previous || previous.nextSeq !== relay.nextSeq || relay.attached
        const record: QuietRecord = isChanged
          ? { nextSeq: relay.nextSeq, sinceMs: nowMs }
          : previous
        records.set(key, record)
        return { ...relay, quietMs: Math.max(0, nowMs - record.sinceMs) }
      })
      for (const key of records.keys()) {
        if (key.startsWith(prefix) && !seen.has(key)) {
          records.delete(key)
        }
      }
      return { ...snapshot, relays }
    }
  }
}

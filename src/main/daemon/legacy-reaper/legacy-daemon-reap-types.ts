/** One daemon-owned chat agent as an older daemon reports it, plus how long it has been quiet. */
export type LegacyRelayObservation = {
  relayId: string
  chatKey: string
  pid: number | null
  attached: boolean
  pendingCount: number
  nextSeq: number
  ackedSeq: number
  isRunning: boolean
  hasUnprovenClose: boolean
  /** Time since the relay was last seen attached or producing a new line; 0 when first seen. */
  quietMs: number
}

/** What one older daemon holds at one moment; the reap decision reads nothing else. */
export type LegacyDaemonSnapshot = {
  protocolVersion: number
  pid: number
  startedAtMs: number
  livePtyCount: number
  isRelayListComplete: boolean
  relays: LegacyRelayObservation[]
}

export type LegacyDaemonVerdict =
  | { action: 'stop' }
  | { action: 'wait'; waitMs: number }
  | { action: 'keep'; reason: string }

import type { LegacyDaemonEndpoint } from './legacy-daemon-connection'
import type { LegacyDaemonVerdict, LegacyRelayObservation } from './legacy-daemon-reap-types'
import type { ProviderRelayListResult } from '../protocol/daemon-provider-relay-protocol'

export type LegacyDaemonChildReport = {
  pid: number
  command: string
  elapsedSeconds: number | null
}

export type LegacyDaemonReport = {
  protocolVersion: number
  socketPath: string
  pid: number | null
  startedAtMs: number | null
  ageMs: number | null
  livePtyCount: number
  relayCount: number
  runningRelayCount: number
  children: LegacyDaemonChildReport[]
  verdict: LegacyDaemonVerdict
}

export type LegacyDaemonReapStatus = 'stopped' | 'retiring' | 'waiting' | 'kept'

export type LegacyDaemonReapOutcome = {
  protocolVersion: number
  pid: number | null
  status: LegacyDaemonReapStatus
  reason?: string
  closedRelayCount: number
  survivingChildPids: number[]
}

export type LegacyDaemonRetiredEvent = {
  protocolVersion: number
  pid: number
  startedAtMs: number
  launchNonce: string
}

export function emptyReport(endpoint: LegacyDaemonEndpoint, reason: string): LegacyDaemonReport {
  return {
    protocolVersion: endpoint.protocolVersion,
    socketPath: endpoint.socketPath,
    pid: null,
    startedAtMs: null,
    ageMs: null,
    livePtyCount: 0,
    relayCount: 0,
    runningRelayCount: 0,
    children: [],
    verdict: { action: 'keep', reason }
  }
}

export function isCollected(relay: { ackedSeq: number; nextSeq: number }): boolean {
  return relay.ackedSeq >= relay.nextSeq - 1
}

export function toRelayObservations(
  listed: ProviderRelayListResult['relays']
): LegacyRelayObservation[] {
  return listed.map((relay) => ({
    relayId: relay.relayId,
    chatKey: relay.chatKey,
    pid: relay.pid,
    attached: relay.attached,
    pendingCount: relay.pendingCount,
    nextSeq: relay.nextSeq,
    ackedSeq: relay.ackedSeq,
    isRunning: relay.exit === null,
    hasUnprovenClose: relay.treeCloseUnproven === true,
    quietMs: 0
  }))
}

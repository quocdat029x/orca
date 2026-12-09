import type { ListSessionsResult } from '../protocol/daemon-rpc-contract'
import type { ProviderRelayListResult } from '../protocol/daemon-provider-relay-protocol'
import type { DiscoveredLegacyDaemonEndpoint } from '../providers/routing/daemon-legacy-adapters'

export type LegacyDaemonEndpoint = DiscoveredLegacyDaemonEndpoint

/** The few daemon RPCs the reaper uses; every one is part of the frozen older-protocol wire. */
export type LegacyDaemonConnection = {
  getIdentity(): { pid: number; startedAtMs: number; launchNonce: string } | null
  listSessions(): Promise<ListSessionsResult>
  listRelays(): Promise<ProviderRelayListResult>
  closeRelay(relayId: string): Promise<boolean>
  shutdownIfIdle(): Promise<boolean>
  disconnect(): void
}

export type LegacyDaemonConnector = (
  endpoint: LegacyDaemonEndpoint
) => Promise<LegacyDaemonConnection>

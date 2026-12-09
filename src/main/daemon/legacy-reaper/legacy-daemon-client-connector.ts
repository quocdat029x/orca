import { DaemonClient, type DaemonClientOptions } from '../transport/client/daemon-client'
import type { DaemonEndpointIdentity } from '../protocol/daemon-hello-protocol'
import type { ListSessionsResult } from '../protocol/daemon-rpc-contract'
import type { ProviderRelayListResult } from '../protocol/daemon-provider-relay-protocol'
import type { LegacyDaemonConnection, LegacyDaemonConnector } from './legacy-daemon-connection'

const SESSION_LIST_TIMEOUT_MS = 10_000
const RELAY_LIST_TIMEOUT_MS = 10_000
const RELAY_CLOSE_TIMEOUT_MS = 30_000
const SHUTDOWN_IF_IDLE_TIMEOUT_MS = 10_000

/** The slice of `DaemonClient` the reaper talks through; tests stand in for it. */
export type LegacyDaemonClientLike = {
  ensureConnected(): Promise<void>
  getDaemonIdentity(): DaemonEndpointIdentity | null
  request<T = unknown>(type: string, payload: unknown, timeoutMs?: number): Promise<T>
  disconnect(): void
}

/** Opens one authenticated, short-lived client per older daemon endpoint. */
export function createLegacyDaemonClientConnector(
  createClient: (options: DaemonClientOptions) => LegacyDaemonClientLike = (options) =>
    new DaemonClient(options)
): LegacyDaemonConnector {
  return async (endpoint): Promise<LegacyDaemonConnection> => {
    const client = createClient({
      socketPath: endpoint.socketPath,
      tokenPath: endpoint.tokenPath,
      protocolVersion: endpoint.protocolVersion
    })
    try {
      await client.ensureConnected()
    } catch (error) {
      client.disconnect()
      throw error
    }
    return {
      getIdentity() {
        const identity = client.getDaemonIdentity()
        return identity
          ? {
              pid: identity.pid,
              startedAtMs: identity.startedAtMs,
              launchNonce: identity.launchNonce
            }
          : null
      },
      listSessions: () =>
        client.request<ListSessionsResult>('listSessions', undefined, SESSION_LIST_TIMEOUT_MS),
      listRelays: () =>
        client.request<ProviderRelayListResult>('relayList', undefined, RELAY_LIST_TIMEOUT_MS),
      async closeRelay(relayId) {
        const reply = await client.request<{ closed?: boolean }>(
          'relayClose',
          { relayId },
          RELAY_CLOSE_TIMEOUT_MS
        )
        return reply?.closed === true
      },
      async shutdownIfIdle() {
        const reply = await client.request<{ retiring?: boolean }>(
          'shutdownIfIdle',
          undefined,
          SHUTDOWN_IF_IDLE_TIMEOUT_MS
        )
        return reply?.retiring === true
      },
      disconnect: () => client.disconnect()
    }
  }
}

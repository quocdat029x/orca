import { describe, expect, it } from 'vitest'
import {
  createLegacyDaemonClientConnector,
  type LegacyDaemonClientLike
} from './legacy-daemon-client-connector'

const ENDPOINT = {
  protocolVersion: 65,
  socketPath: '/tmp/daemon-v65.sock',
  tokenPath: '/tmp/daemon-v65.token',
  pidPath: '/tmp/daemon-v65.pid'
}

function fakeClient(replies: Record<string, unknown>) {
  const requests: { type: string; payload: unknown }[] = []
  const state = { connected: false, disconnected: false }
  const client: LegacyDaemonClientLike = {
    ensureConnected: async () => {
      state.connected = true
    },
    getDaemonIdentity: () => ({ pid: 12993, startedAtMs: 7, launchNonce: 'nonce' }),
    request: async <T>(type: string, payload: unknown) => {
      requests.push({ type, payload })
      return replies[type] as T
    },
    disconnect: () => {
      state.disconnected = true
    }
  }
  return { client, requests, state }
}

describe('createLegacyDaemonClientConnector', () => {
  it('connects with the endpoint paths and the endpoint protocol version', async () => {
    const created: unknown[] = []
    const { client } = fakeClient({})
    const connect = createLegacyDaemonClientConnector((options) => {
      created.push(options)
      return client
    })

    await connect(ENDPOINT)

    expect(created).toEqual([
      { socketPath: ENDPOINT.socketPath, tokenPath: ENDPOINT.tokenPath, protocolVersion: 65 }
    ])
  })

  it('reads the daemon pid and start time from the authenticated hello', async () => {
    const { client } = fakeClient({})
    const connection = await createLegacyDaemonClientConnector(() => client)(ENDPOINT)
    expect(connection.getIdentity()).toEqual({ pid: 12993, startedAtMs: 7, launchNonce: 'nonce' })
  })

  it('lists sessions, lists every relay, closes one relay and asks for an idle retirement', async () => {
    const { client, requests } = fakeClient({
      listSessions: { sessions: [] },
      relayList: { relays: [] },
      relayClose: { closed: true },
      shutdownIfIdle: { retiring: true }
    })
    const connection = await createLegacyDaemonClientConnector(() => client)(ENDPOINT)

    await connection.listSessions()
    await connection.listRelays()
    const closed = await connection.closeRelay('relay-9')
    const retiring = await connection.shutdownIfIdle()

    expect(closed).toBe(true)
    expect(retiring).toBe(true)
    expect(requests).toEqual([
      { type: 'listSessions', payload: undefined },
      { type: 'relayList', payload: undefined },
      { type: 'relayClose', payload: { relayId: 'relay-9' } },
      { type: 'shutdownIfIdle', payload: undefined }
    ])
  })

  it('treats any reply but an explicit yes as a refusal', async () => {
    const { client } = fakeClient({ relayClose: { closed: false }, shutdownIfIdle: {} })
    const connection = await createLegacyDaemonClientConnector(() => client)(ENDPOINT)
    expect(await connection.closeRelay('relay-9')).toBe(false)
    expect(await connection.shutdownIfIdle()).toBe(false)
  })

  it('disconnects the client when it is told to', async () => {
    const { client, state } = fakeClient({})
    const connection = await createLegacyDaemonClientConnector(() => client)(ENDPOINT)
    connection.disconnect()
    expect(state.disconnected).toBe(true)
  })

  it('disconnects and rethrows when the daemon cannot be reached', async () => {
    const { client, state } = fakeClient({})
    client.ensureConnected = async () => {
      throw new Error('ECONNREFUSED')
    }
    await expect(createLegacyDaemonClientConnector(() => client)(ENDPOINT)).rejects.toThrow(
      'ECONNREFUSED'
    )
    expect(state.disconnected).toBe(true)
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

const stopLegacyDaemonReaping = vi.fn()
const startLegacyDaemonReaping = vi.fn()

import type * as DaemonLaunchPaths from '../../launch/daemon-launch-paths'

vi.mock('../../legacy-reaper/legacy-daemon-reap-service', () => ({
  stopLegacyDaemonReaping: () => stopLegacyDaemonReaping(),
  startLegacyDaemonReaping: (runtimeDir: string) => startLegacyDaemonReaping(runtimeDir)
}))
vi.mock('../../launch/daemon-launch-paths', async (importOriginal) => ({
  ...(await importOriginal<typeof DaemonLaunchPaths>()),
  getDaemonRuntimeDirPath: () => '/fake/runtime'
}))

import { disconnectDaemon, installDaemonProvider, shutdownDaemon } from './daemon-provider-state'
import type { DaemonProvider } from './daemon-provider-routing'

describe('legacy daemon reaping lifecycle', () => {
  beforeEach(() => {
    stopLegacyDaemonReaping.mockClear()
    startLegacyDaemonReaping.mockClear()
  })

  it('starts reaping older daemons for the runtime dir once a daemon provider is installed', () => {
    installDaemonProvider(null, {
      dispose: vi.fn(),
      disconnectOnly: vi.fn(async () => {})
    } as unknown as DaemonProvider)
    expect(startLegacyDaemonReaping).toHaveBeenCalledWith('/fake/runtime')
  })

  it('stops reaping when the app disconnects from its daemons', async () => {
    await disconnectDaemon()
    expect(stopLegacyDaemonReaping).toHaveBeenCalledTimes(1)
  })

  it('stops reaping when the daemons are shut down', async () => {
    await shutdownDaemon()
    expect(stopLegacyDaemonReaping).toHaveBeenCalledTimes(1)
  })
})

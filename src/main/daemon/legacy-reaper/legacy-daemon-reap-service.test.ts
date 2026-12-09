import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const settleRetiredProviderRelayStart = vi.fn()
const invalidateProviderRelayInstanceListing = vi.fn()

vi.mock('../../provider-relay/provider-relay-ownership', () => ({
  settleRetiredProviderRelayStart: (instance: string) => settleRetiredProviderRelayStart(instance)
}))
vi.mock('../../provider-relay/provider-relay-instance-listing', () => ({
  invalidateProviderRelayInstanceListing: (instance?: string) =>
    invalidateProviderRelayInstanceListing(instance)
}))

import {
  createLegacyDaemonReaperForRuntimeDir,
  describeLegacyReapPass,
  forgetRetiredLegacyDaemon,
  getLegacyDaemonReaper,
  LEGACY_REAP_QUIET_MS,
  startLegacyDaemonReaping,
  stopLegacyDaemonReaping
} from './legacy-daemon-reap-service'

describe('legacy daemon reap service', () => {
  let runtimeDir: string

  beforeEach(() => {
    runtimeDir = mkdtempSync(join(tmpdir(), 'orca-legacy-reap-'))
    settleRetiredProviderRelayStart.mockClear()
    invalidateProviderRelayInstanceListing.mockClear()
  })

  afterEach(() => {
    stopLegacyDaemonReaping()
    rmSync(runtimeDir, { recursive: true, force: true })
  })

  it('finds nothing to report in a runtime dir with no older daemons', async () => {
    const reaper = createLegacyDaemonReaperForRuntimeDir(runtimeDir)
    await expect(reaper.survey()).resolves.toEqual([])
    await expect(reaper.reap()).resolves.toEqual([])
  })

  it('waits at least ten minutes of silence before a detached agent counts as idle', () => {
    expect(LEGACY_REAP_QUIET_MS).toBeGreaterThanOrEqual(10 * 60_000)
  })

  it('makes the host drop the relay records of a retired daemon start', () => {
    forgetRetiredLegacyDaemon({
      protocolVersion: 65,
      pid: 12993,
      startedAtMs: 1,
      launchNonce: 'nonce-1'
    })
    expect(settleRetiredProviderRelayStart).toHaveBeenCalledWith('nonce-1')
    expect(invalidateProviderRelayInstanceListing).toHaveBeenCalledWith('nonce-1')
  })

  it('hands out the running reaper once reaping has started and none after it stops', () => {
    expect(getLegacyDaemonReaper()).toBeNull()
    startLegacyDaemonReaping(runtimeDir)
    expect(getLegacyDaemonReaper()).not.toBeNull()
    stopLegacyDaemonReaping()
    expect(getLegacyDaemonReaper()).toBeNull()
  })

  it('describes a pass only when it stopped a daemon', () => {
    expect(
      describeLegacyReapPass([
        {
          protocolVersion: 65,
          pid: 1,
          status: 'kept',
          closedRelayCount: 0,
          survivingChildPids: []
        },
        {
          protocolVersion: 66,
          pid: 2,
          status: 'waiting',
          closedRelayCount: 0,
          survivingChildPids: []
        }
      ])
    ).toBeNull()
    expect(
      describeLegacyReapPass([
        {
          protocolVersion: 65,
          pid: 12993,
          status: 'stopped',
          closedRelayCount: 61,
          survivingChildPids: []
        },
        {
          protocolVersion: 66,
          pid: 49200,
          status: 'retiring',
          closedRelayCount: 17,
          survivingChildPids: [7]
        }
      ])
    ).toBe(
      '[legacy-daemon-reaper] stopped idle older daemons: v65 pid 12993 (61 agents closed); v66 pid 49200 retiring (17 agents closed, 1 child still running)'
    )
  })

  it('starts only one schedule for repeated starts', () => {
    startLegacyDaemonReaping(runtimeDir)
    const first = getLegacyDaemonReaper()
    startLegacyDaemonReaping(runtimeDir)
    expect(getLegacyDaemonReaper()).toBe(first)
  })
})

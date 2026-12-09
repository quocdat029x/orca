import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LegacyDaemonReaper } from '../../../../daemon/legacy-reaper/legacy-daemon-reaper'

const survey = vi.fn()
const reap = vi.fn()
let reaper: LegacyDaemonReaper | null = null

vi.mock('../../../../daemon/legacy-reaper/legacy-daemon-reap-service', () => ({
  getLegacyDaemonReaper: () => reaper
}))

import { TerminalDaemonLegacyParams } from '../../../../../shared/rpc-contract/terminal/terminal-daemon-params'
import { TERMINAL_DAEMON_METHODS } from './terminal-daemon'

function method(name: string) {
  const found = TERMINAL_DAEMON_METHODS.find((candidate) => candidate.name === name)
  if (!found) {
    throw new Error(`missing ${name}`)
  }
  return found as unknown as {
    permission: string
    share: unknown
    params: unknown
    handler: (params: unknown, ctx: unknown) => Promise<unknown>
  }
}

describe('terminalDaemon legacy methods', () => {
  beforeEach(() => {
    survey.mockReset()
    reap.mockReset()
    reaper = { survey, reap }
  })

  it('lists what a reap would do, with the requested quiet window', async () => {
    survey.mockResolvedValue([{ protocolVersion: 65 }])

    const result = await method('terminalDaemon.legacyList').handler({ quietMinutes: 5 }, {})

    expect(survey).toHaveBeenCalledWith({ quietMs: 5 * 60_000 })
    expect(result).toEqual({ daemons: [{ protocolVersion: 65 }] })
  })

  it('uses the default quiet window when none is given', async () => {
    survey.mockResolvedValue([])
    await method('terminalDaemon.legacyList').handler({}, {})
    expect(survey).toHaveBeenCalledWith({})
  })

  it('stops idle older daemons and returns what happened to each', async () => {
    reap.mockResolvedValue([{ protocolVersion: 65, status: 'stopped' }])

    const result = await method('terminalDaemon.legacyReap').handler({ quietMinutes: 0 }, {})

    expect(reap).toHaveBeenCalledWith({ quietMs: 0 })
    expect(result).toEqual({ outcomes: [{ protocolVersion: 65, status: 'stopped' }] })
  })

  it('refuses both calls while the host runs no terminal daemon', async () => {
    reaper = null
    await expect(method('terminalDaemon.legacyList').handler({}, {})).rejects.toThrow(
      'terminal daemon'
    )
    await expect(method('terminalDaemon.legacyReap').handler({}, {})).rejects.toThrow(
      'terminal daemon'
    )
  })

  it('lets a workspace caller list but only a host admin reap', () => {
    expect(method('terminalDaemon.legacyList').permission).toBe('workspace')
    expect(method('terminalDaemon.legacyReap').permission).toBe('host-admin')
  })

  it('accepts a whole number of minutes up to a day and nothing else', () => {
    expect(TerminalDaemonLegacyParams.safeParse({ quietMinutes: 0 }).success).toBe(true)
    expect(TerminalDaemonLegacyParams.safeParse({ quietMinutes: 1440 }).success).toBe(true)
    expect(TerminalDaemonLegacyParams.safeParse({}).success).toBe(true)
    expect(TerminalDaemonLegacyParams.safeParse({ quietMinutes: -1 }).success).toBe(false)
    expect(TerminalDaemonLegacyParams.safeParse({ quietMinutes: 1441 }).success).toBe(false)
    expect(TerminalDaemonLegacyParams.safeParse({ quietMinutes: 1.5 }).success).toBe(false)
  })
})

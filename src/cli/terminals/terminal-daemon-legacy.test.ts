import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuntimeClientError } from '../runtime/connection/types'
import { TERMINAL_DAEMON_HANDLERS } from './terminal-daemon'

function run(
  command: string,
  flags: Record<string, string | boolean>,
  result: unknown,
  json = false
) {
  const call = vi.fn(async () => ({ result }))
  const promise = TERMINAL_DAEMON_HANDLERS[command]({
    flags: new Map(Object.entries(flags)),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the legacy commands use only client.call, supplied here.
    client: { call } as never,
    cwd: '/',
    json,
    rawArgs: command.split(' ')
  })
  return { call, promise }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('orca terminal-daemon legacy list', () => {
  it('asks the host for a dry run and prints the formatted report', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { call, promise } = run('terminal-daemon legacy list', {}, { daemons: [] })
    await promise
    expect(call).toHaveBeenCalledWith('terminalDaemon.legacyList', undefined)
    expect(log).toHaveBeenCalledWith('No older terminal daemons are running.')
  })

  it('passes --quiet-minutes through, including 0', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { call, promise } = run(
      'terminal-daemon legacy list',
      { 'quiet-minutes': '0' },
      { daemons: [] }
    )
    await promise
    expect(call).toHaveBeenCalledWith('terminalDaemon.legacyList', { quietMinutes: 0 })
  })

  it.each(['-1', '1441', 'abc', '1.5', ''])('rejects --quiet-minutes %j', async (value) => {
    const { call, promise } = run(
      'terminal-daemon legacy list',
      { 'quiet-minutes': value },
      { daemons: [] }
    )
    await expect(promise).rejects.toMatchObject({ code: 'invalid_argument' })
    expect(call).not.toHaveBeenCalled()
  })

  it('rejects --quiet-minutes without a value', async () => {
    const { promise } = run('terminal-daemon legacy list', { 'quiet-minutes': true }, {})
    await expect(promise).rejects.toBeInstanceOf(RuntimeClientError)
  })
})

describe('orca terminal-daemon legacy reap', () => {
  it('refuses without --yes and never calls the host', async () => {
    const { call, promise } = run('terminal-daemon legacy reap', {}, { outcomes: [] })
    await expect(promise).rejects.toMatchObject({ code: 'confirmation_required' })
    expect(call).not.toHaveBeenCalled()
  })

  it('stops the daemons with --yes and prints what happened', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { call, promise } = run(
      'terminal-daemon legacy reap',
      { yes: true, 'quiet-minutes': '5' },
      {
        outcomes: [
          {
            protocolVersion: 65,
            pid: 12993,
            status: 'stopped',
            closedRelayCount: 3,
            survivingChildPids: []
          }
        ]
      }
    )
    await promise
    expect(call).toHaveBeenCalledWith('terminalDaemon.legacyReap', { quietMinutes: 5 })
    expect(log).toHaveBeenCalledWith('v65 pid 12993: stopped, 3 agents closed.')
  })

  it('prints the raw result with --json', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { promise } = run('terminal-daemon legacy reap', { yes: true }, { outcomes: [] }, true)
    await promise
    expect(String(log.mock.calls[0][0])).toContain('"outcomes"')
  })
})

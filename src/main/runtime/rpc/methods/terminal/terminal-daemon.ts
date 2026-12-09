import { TerminalLimitUpdateParams } from '../../../../../shared/rpc-contract/terminal/terminal-limit-params'
import {
  TerminalDaemonLegacyParams,
  TerminalDaemonRestartSeveredParams
} from '../../../../../shared/rpc-contract/terminal/terminal-daemon-params'
import {
  readSeveredDaemonStatus,
  restartSeveredDaemon
} from '../../../../daemon/providers/lifecycle/daemon-host-image-state'
import type { LegacyDaemonReaper } from '../../../../daemon/legacy-reaper/legacy-daemon-reaper'
import { defineMethod } from '../../core'

/** Loads the reaper on first use so the RPC table does not pull in the daemon providers. */
async function requireLegacyDaemonReaper(): Promise<LegacyDaemonReaper> {
  const { getLegacyDaemonReaper } =
    await import('../../../../daemon/legacy-reaper/legacy-daemon-reap-service')
  const reaper = getLegacyDaemonReaper()
  if (!reaper) {
    throw new Error('This Orca host is not running a terminal daemon')
  }
  return reaper
}

function legacyOptions(params: { quietMinutes?: number }): { quietMs?: number } {
  return params.quietMinutes === undefined ? {} : { quietMs: params.quietMinutes * 60_000 }
}

export const TERMINAL_DAEMON_METHODS = [
  defineMethod({
    name: 'terminalDaemon.limit',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (_params, { runtime }) => runtime.terminalLimit()
  }),
  defineMethod({
    name: 'terminalDaemon.setLimit',
    permission: 'host-admin',
    share: 'not-shared',
    params: TerminalLimitUpdateParams,
    handler: async (params, { runtime }) => runtime.terminalLimit(params)
  }),
  defineMethod({
    name: 'terminalDaemon.severedStatus',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    // Why `daemon` is additive: older CLIs read only `severed`.
    handler: async () => ({
      severed: await readSeveredDaemonStatus(),
      // Import the probe lazily to avoid loading daemon providers with the RPC table.
      daemon: await (
        await import('../../../../daemon/health/daemon-liveness-report')
      ).readTerminalDaemonLiveness()
    })
  }),
  defineMethod({
    name: 'terminalDaemon.restartSevered',
    permission: 'host-admin',
    share: 'not-shared',
    params: TerminalDaemonRestartSeveredParams,
    handler: async (params) => restartSeveredDaemon(params)
  }),
  defineMethod({
    name: 'terminalDaemon.legacyList',
    permission: 'workspace',
    share: 'not-shared',
    params: TerminalDaemonLegacyParams,
    handler: async (params) => ({
      daemons: await (await requireLegacyDaemonReaper()).survey(legacyOptions(params))
    })
  }),
  defineMethod({
    name: 'terminalDaemon.legacyReap',
    permission: 'host-admin',
    share: 'not-shared',
    params: TerminalDaemonLegacyParams,
    handler: async (params) => ({
      outcomes: await (await requireLegacyDaemonReaper()).reap(legacyOptions(params))
    })
  })
]

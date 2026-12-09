import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const TERMINAL_DAEMON_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['terminal-daemon', 'status'],
    summary:
      'Report whether the terminal daemon is running, its process ceiling, and whether it still has its program files',
    usage: 'orca terminal-daemon status [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'The daemon is reported live, exited, or unverifiable. Orca starts a new daemon with the next terminal after one exits, so exited between a crash and that terminal is expected.',
      'For a live daemon it also reports the terminal process ceiling: on with its limit, or off with the reason.',
      'On Linux AppImage, a daemon started by an earlier Orca can outlive the files it runs from. Orca keeps it so its terminals keep running, but new terminals are not kept across restarts until it is restarted.'
    ],
    examples: ['orca terminal-daemon status --json']
  },
  {
    path: ['terminal-daemon', 'restart'],
    destructive: true,
    summary: 'Restart a terminal daemon whose program files are gone',
    usage: 'orca terminal-daemon restart --yes [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'yes'],
    notes: [
      'Restarting ENDS every process running in its terminals. Agents that support resume can be resumed afterwards; shells and other jobs must be started again.',
      'The host re-checks that the daemon is still the one reported by status before stopping it, and refuses otherwise.'
    ],
    examples: ['orca terminal-daemon restart --yes']
  },
  {
    path: ['terminal-daemon', 'legacy', 'list'],
    summary:
      'List terminal daemons from older Orca versions and what a reap would do to each (dry run)',
    usage: 'orca terminal-daemon legacy list [--quiet-minutes <n>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'quiet-minutes'],
    notes: [
      'Shows each older daemon with its protocol version, pid, age, terminals, agents and child processes, and whether a reap would stop it, wait, or keep it.',
      'A daemon is kept while any agent is attached to an app, has unread output, or a terminal is live. Otherwise its agents must have produced no new output for --quiet-minutes (default 15) before it is stopped.',
      'Nothing is stopped by this command.'
    ],
    examples: ['orca terminal-daemon legacy list', 'orca terminal-daemon legacy list --json']
  },
  {
    path: ['terminal-daemon', 'legacy', 'reap'],
    destructive: true,
    summary: 'Stop older terminal daemons that have no live agent turn, with their agent processes',
    usage: 'orca terminal-daemon legacy reap --yes [--quiet-minutes <n>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'yes', 'quiet-minutes'],
    notes: [
      'Runs the same pass Orca runs on its own after startup and every few minutes. Run `orca terminal-daemon legacy list` first to see what it would stop.',
      'A daemon with a live agent turn, an attached agent, unread output or a live terminal is left alone and checked again later, so running work is not lost.',
      'Agents are closed through the daemon, never by signalling processes from outside it.'
    ],
    examples: ['orca terminal-daemon legacy reap --yes']
  }
]

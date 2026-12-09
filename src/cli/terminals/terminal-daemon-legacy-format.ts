export type LegacyDaemonVerdictEntry =
  | { action: 'stop' }
  | { action: 'wait'; waitMs: number }
  | { action: 'keep'; reason: string }

export type LegacyDaemonListEntry = {
  protocolVersion: number
  socketPath: string
  pid: number | null
  startedAtMs: number | null
  ageMs: number | null
  livePtyCount: number
  relayCount: number
  runningRelayCount: number
  children: { pid: number; command: string; elapsedSeconds: number }[]
  verdict: LegacyDaemonVerdictEntry
}

export type LegacyDaemonReapEntry = {
  protocolVersion: number
  pid: number | null
  status: 'stopped' | 'retiring' | 'waiting' | 'kept'
  reason?: string
  closedRelayCount: number
  survivingChildPids: number[]
}

const NO_DAEMONS_MESSAGE = 'No older terminal daemons are running.'
const COMMAND_LIMIT = 60
const MS_PER_MINUTE = 60_000

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`
}

function formatAge(ageMs: number | null): string {
  if (ageMs === null) {
    return 'age unknown'
  }
  const totalMinutes = Math.floor(ageMs / MS_PER_MINUTE)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) {
    return `up ${days}d ${hours}h`
  }
  if (hours > 0) {
    return `up ${hours}h ${minutes}m`
  }
  return `up ${minutes}m`
}

function describeDaemon(entry: LegacyDaemonListEntry | LegacyDaemonReapEntry): string {
  return `v${entry.protocolVersion} pid ${entry.pid === null ? 'unknown' : entry.pid}`
}

function truncateCommand(command: string): string {
  return command.length > COMMAND_LIMIT ? `${command.slice(0, COMMAND_LIMIT - 1)}…` : command
}

function summarizeChildren(children: LegacyDaemonListEntry['children']): string {
  const counts = new Map<string, number>()
  for (const child of children) {
    const key = truncateCommand(child.command)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([command, count]) => (count > 1 ? `${command} ×${count}` : command))
    .join(', ')
}

function describeVerdict(verdict: LegacyDaemonVerdictEntry): string {
  if (verdict.action === 'stop') {
    return 'Would stop: no agent turn is live, so its agents and the daemon can be closed.'
  }
  if (verdict.action === 'wait') {
    const minutes = Math.max(1, Math.ceil(verdict.waitMs / MS_PER_MINUTE))
    return `Waiting: about ${plural(minutes, 'more minute')} until its agents have been quiet long enough.`
  }
  return `Kept: ${verdict.reason}`
}

function formatListEntry(entry: LegacyDaemonListEntry): string[] {
  const lines = [
    `${describeDaemon(entry)}, ${formatAge(entry.ageMs)}`,
    `  ${plural(entry.livePtyCount, 'terminal')}, ${plural(entry.relayCount, 'agent')} (${entry.runningRelayCount} running), ${plural(entry.children.length, 'child process', 'child processes')}`
  ]
  if (entry.children.length > 0) {
    lines.push(`  ${summarizeChildren(entry.children)}`)
  }
  lines.push(`  ${describeVerdict(entry.verdict)}`)
  return lines
}

/** Renders the dry-run report of older terminal daemons and what a reap would do. */
export function formatLegacyDaemonList(entries: readonly LegacyDaemonListEntry[]): string {
  if (entries.length === 0) {
    return NO_DAEMONS_MESSAGE
  }
  const lines = entries.flatMap(formatListEntry)
  lines.push('')
  lines.push('Nothing was stopped.')
  if (entries.some((entry) => entry.verdict.action === 'stop')) {
    lines.push(
      'Run `orca terminal-daemon legacy reap --yes` to stop the daemons marked "Would stop".'
    )
  }
  return lines.join('\n')
}

function formatReapEntry(entry: LegacyDaemonReapEntry): string {
  const prefix = `${describeDaemon(entry)}:`
  if (entry.status === 'stopped') {
    return `${prefix} stopped, ${plural(entry.closedRelayCount, 'agent')} closed.`
  }
  if (entry.status === 'retiring') {
    const survivors = entry.survivingChildPids.length
    const tail =
      survivors > 0
        ? `, ${plural(survivors, 'child process', 'child processes')} still running`
        : ''
    return `${prefix} shutting down, ${plural(entry.closedRelayCount, 'agent')} closed${tail}.`
  }
  if (entry.status === 'waiting') {
    return `${prefix} waiting, its agents have not been quiet long enough yet.`
  }
  return entry.reason ? `${prefix} kept, ${entry.reason}.` : `${prefix} kept.`
}

/** Renders what a reap pass did to each older terminal daemon. */
export function formatLegacyDaemonReap(entries: readonly LegacyDaemonReapEntry[]): string {
  if (entries.length === 0) {
    return NO_DAEMONS_MESSAGE
  }
  return entries.map(formatReapEntry).join('\n')
}

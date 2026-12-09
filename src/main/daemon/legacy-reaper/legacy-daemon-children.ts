import { execFile } from 'node:child_process'

export type LegacyProcessRow = {
  pid: number
  ppid: number
  elapsedSeconds: number | null
  command: string
}

const PS_TIMEOUT_MS = 5_000
const PS_MAX_BUFFER_BYTES = 16 * 1024 * 1024

/** Reads `ps` elapsed time (`[[dd-]hh:]mm:ss`) as seconds, or null when it is not that shape. */
export function parseElapsedSeconds(text: string): number | null {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(text)
  if (!match) {
    return null
  }
  const [, days, hours, minutes, seconds] = match
  return (
    Number(days ?? 0) * 86_400 + Number(hours ?? 0) * 3_600 + Number(minutes) * 60 + Number(seconds)
  )
}

/** Parses `ps -axo pid=,ppid=,etime=,command=` output; lines it cannot read are skipped. */
export function parseLegacyProcessRows(output: string): LegacyProcessRow[] {
  const rows: LegacyProcessRow[] = []
  for (const line of output.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*?)\s*$/.exec(line)
    if (!match || parseElapsedSeconds(match[3]) === null) {
      continue
    }
    rows.push({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      elapsedSeconds: parseElapsedSeconds(match[3]),
      command: match[4]
    })
  }
  return rows
}

/** Every descendant of `daemonPid`, parents before children; the daemon itself is not included. */
export function collectLegacyDaemonChildren(
  daemonPid: number,
  rows: readonly LegacyProcessRow[]
): LegacyProcessRow[] {
  const childrenByParent = new Map<number, LegacyProcessRow[]>()
  for (const row of rows) {
    childrenByParent.set(row.ppid, [...(childrenByParent.get(row.ppid) ?? []), row])
  }
  const found: LegacyProcessRow[] = []
  const visited = new Set<number>([daemonPid])
  const queue = [daemonPid]
  for (let index = 0; index < queue.length; index += 1) {
    for (const child of childrenByParent.get(queue[index]) ?? []) {
      if (!visited.has(child.pid)) {
        visited.add(child.pid)
        found.push(child)
        queue.push(child.pid)
      }
    }
  }
  return found
}

/** Reads the whole process table; null when `ps` is unavailable (Windows) or fails. */
export function readLegacyProcessRows(): Promise<LegacyProcessRow[] | null> {
  if (process.platform === 'win32') {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    execFile(
      'ps',
      ['-axo', 'pid=,ppid=,etime=,command='],
      { timeout: PS_TIMEOUT_MS, maxBuffer: PS_MAX_BUFFER_BYTES },
      (error, stdout) => resolve(error ? null : parseLegacyProcessRows(stdout))
    )
  })
}

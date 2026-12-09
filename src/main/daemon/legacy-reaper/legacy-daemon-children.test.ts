import { spawn, type ChildProcess } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectLegacyDaemonChildren,
  parseElapsedSeconds,
  parseLegacyProcessRows,
  readLegacyProcessRows
} from './legacy-daemon-children'

describe('parseElapsedSeconds', () => {
  it.each([
    ['00:05', 5],
    ['12:34', 754],
    ['1:02:03', 3723],
    ['7-01:02:03', 7 * 86_400 + 3723]
  ])('reads %s', (text, seconds) => {
    expect(parseElapsedSeconds(text)).toBe(seconds)
  })

  it('returns null for text it cannot read', () => {
    expect(parseElapsedSeconds('soon')).toBeNull()
  })
})

describe('parseLegacyProcessRows', () => {
  it('keeps the full command line, spaces included', () => {
    const rows = parseLegacyProcessRows(
      [
        '12993     1 7-00:10:00 /Applications/Orca.app/Contents/MacOS/Orca daemon-main.js',
        '13500 12993    05:00 omp acp --mode json',
        'garbage line'
      ].join('\n')
    )
    expect(rows).toEqual([
      {
        pid: 12993,
        ppid: 1,
        elapsedSeconds: 7 * 86_400 + 600,
        command: '/Applications/Orca.app/Contents/MacOS/Orca daemon-main.js'
      },
      { pid: 13500, ppid: 12993, elapsedSeconds: 300, command: 'omp acp --mode json' }
    ])
  })
})

describe('collectLegacyDaemonChildren', () => {
  const rows = [
    { pid: 10, ppid: 1, elapsedSeconds: 900, command: 'daemon' },
    { pid: 11, ppid: 10, elapsedSeconds: 800, command: 'orca-provider-exec omp' },
    { pid: 12, ppid: 11, elapsedSeconds: 700, command: 'omp acp' },
    { pid: 20, ppid: 1, elapsedSeconds: 900, command: 'other daemon' },
    { pid: 21, ppid: 20, elapsedSeconds: 10, command: 'omp acp' }
  ]

  it('collects every descendant of the daemon and nothing else', () => {
    expect(collectLegacyDaemonChildren(10, rows).map((row) => row.pid)).toEqual([11, 12])
  })

  it('returns no children for an unknown daemon pid', () => {
    expect(collectLegacyDaemonChildren(99, rows)).toEqual([])
  })
})

describe('readLegacyProcessRows', () => {
  let child: ChildProcess | null = null

  afterEach(() => {
    child?.kill('SIGKILL')
    child = null
  })

  it('reads a spawned sleeper as a child of this process', async () => {
    child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
    const rows = await readLegacyProcessRows()
    const mine = collectLegacyDaemonChildren(process.pid, rows ?? [])
    expect(mine.some((row) => row.pid === child?.pid)).toBe(true)
  })
})

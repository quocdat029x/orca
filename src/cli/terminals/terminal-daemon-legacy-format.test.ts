import { describe, expect, it } from 'vitest'
import {
  formatLegacyDaemonList,
  formatLegacyDaemonReap,
  type LegacyDaemonListEntry,
  type LegacyDaemonReapEntry
} from './terminal-daemon-legacy-format'

const DAY_MS = 86_400_000

function entry(overrides: Partial<LegacyDaemonListEntry> = {}): LegacyDaemonListEntry {
  return {
    protocolVersion: 65,
    socketPath: '/x/daemon-v65.sock',
    pid: 12993,
    startedAtMs: 1,
    ageMs: 7 * DAY_MS + 3 * 3_600_000,
    livePtyCount: 0,
    relayCount: 3,
    runningRelayCount: 3,
    children: [
      { pid: 5, command: 'orca-provider-exec omp acp', elapsedSeconds: 10 },
      { pid: 6, command: 'omp acp --mode json', elapsedSeconds: 10 },
      { pid: 7, command: 'omp acp --mode json', elapsedSeconds: 10 }
    ],
    verdict: { action: 'stop' },
    ...overrides
  }
}

describe('formatLegacyDaemonList', () => {
  it('says so when there are no older daemons', () => {
    expect(formatLegacyDaemonList([])).toBe('No older terminal daemons are running.')
  })

  it('describes each daemon and what a reap would do, and says nothing was stopped', () => {
    const text = formatLegacyDaemonList([entry()])
    expect(text).toContain('v65 pid 12993')
    expect(text).toContain('up 7d 3h')
    expect(text).toContain('3 agents (3 running)')
    expect(text).toContain('3 child processes')
    expect(text).toContain('omp acp --mode json ×2')
    expect(text).toContain('Would stop')
    expect(text).toContain('Nothing was stopped.')
    expect(text).toContain('orca terminal-daemon legacy reap --yes')
  })

  it('shows how long a waiting daemon still needs and why a kept one stays', () => {
    const text = formatLegacyDaemonList([
      entry({ verdict: { action: 'wait', waitMs: 12 * 60_000 } }),
      entry({
        protocolVersion: 66,
        pid: 49200,
        verdict: { action: 'keep', reason: 'a relay is attached to an app' }
      })
    ])
    expect(text).toContain('Waiting: about 12 more minutes')
    expect(text).toContain('Kept: a relay is attached to an app')
    expect(text).not.toContain('orca terminal-daemon legacy reap --yes')
  })

  it('describes a daemon it could not read without a pid', () => {
    const text = formatLegacyDaemonList([
      entry({
        pid: null,
        ageMs: null,
        children: [],
        verdict: { action: 'keep', reason: 'the daemon did not answer' }
      })
    ])
    expect(text).toContain('v65 pid unknown')
    expect(text).toContain('Kept: the daemon did not answer')
  })
})

describe('formatLegacyDaemonReap', () => {
  it('reports what happened to each daemon', () => {
    const outcomes: LegacyDaemonReapEntry[] = [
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
        status: 'kept',
        reason: 'a relay is attached to an app',
        closedRelayCount: 0,
        survivingChildPids: []
      },
      {
        protocolVersion: 67,
        pid: 3,
        status: 'waiting',
        closedRelayCount: 0,
        survivingChildPids: []
      },
      {
        protocolVersion: 68,
        pid: 4,
        status: 'retiring',
        closedRelayCount: 2,
        survivingChildPids: [9]
      }
    ]
    expect(formatLegacyDaemonReap(outcomes).split('\n')).toEqual([
      'v65 pid 12993: stopped, 61 agents closed.',
      'v66 pid 49200: kept, a relay is attached to an app.',
      'v67 pid 3: waiting, its agents have not been quiet long enough yet.',
      'v68 pid 4: shutting down, 2 agents closed, 1 child process still running.'
    ])
  })

  it('says so when there was nothing to do', () => {
    expect(formatLegacyDaemonReap([])).toBe('No older terminal daemons are running.')
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LegacyDaemonReapOutcome } from './legacy-daemon-reaper'
import { createLegacyDaemonReapScheduler } from './legacy-daemon-reap-scheduler'

const FIRST_MS = 60_000
const EVERY_MS = 300_000

function stopped(protocolVersion: number): LegacyDaemonReapOutcome {
  return { protocolVersion, pid: 1, status: 'stopped', closedRelayCount: 1, survivingChildPids: [] }
}

describe('createLegacyDaemonReapScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function setup(reap: () => Promise<LegacyDaemonReapOutcome[]>) {
    const passes: LegacyDaemonReapOutcome[][] = []
    const errors: unknown[] = []
    const scheduler = createLegacyDaemonReapScheduler({
      reap,
      firstDelayMs: FIRST_MS,
      intervalMs: EVERY_MS,
      onPass: (outcomes) => passes.push(outcomes),
      onError: (error) => errors.push(error)
    })
    return { scheduler, passes, errors }
  }

  it('runs the first pass after the startup delay and not before', async () => {
    const reap = vi.fn(async () => [stopped(65)])
    const { scheduler, passes } = setup(reap)
    scheduler.start()

    await vi.advanceTimersByTimeAsync(FIRST_MS - 1)
    expect(reap).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(reap).toHaveBeenCalledTimes(1)
    expect(passes).toEqual([[stopped(65)]])
    scheduler.stop()
  })

  it('repeats on the interval after each pass finishes', async () => {
    const reap = vi.fn(async () => [])
    const { scheduler } = setup(reap)
    scheduler.start()

    await vi.advanceTimersByTimeAsync(FIRST_MS)
    await vi.advanceTimersByTimeAsync(EVERY_MS)
    await vi.advanceTimersByTimeAsync(EVERY_MS)

    expect(reap).toHaveBeenCalledTimes(3)
    scheduler.stop()
  })

  it('does not start a pass while the previous one is still running', async () => {
    let release: () => void = () => {}
    const reap = vi.fn(
      () =>
        new Promise<LegacyDaemonReapOutcome[]>((resolve) => {
          release = () => resolve([])
        })
    )
    const { scheduler } = setup(reap)
    scheduler.start()

    await vi.advanceTimersByTimeAsync(FIRST_MS + EVERY_MS * 3)
    expect(reap).toHaveBeenCalledTimes(1)

    release()
    await vi.advanceTimersByTimeAsync(EVERY_MS)
    expect(reap).toHaveBeenCalledTimes(2)
    scheduler.stop()
  })

  it('keeps its schedule after a pass fails and reports the failure', async () => {
    const reap = vi
      .fn<() => Promise<LegacyDaemonReapOutcome[]>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue([])
    const { scheduler, errors } = setup(reap)
    scheduler.start()

    await vi.advanceTimersByTimeAsync(FIRST_MS + EVERY_MS)

    expect(reap).toHaveBeenCalledTimes(2)
    expect(errors).toHaveLength(1)
    scheduler.stop()
  })

  it('stops scheduling once stopped, even for a pass still in flight', async () => {
    let release: () => void = () => {}
    const reap = vi.fn(
      () =>
        new Promise<LegacyDaemonReapOutcome[]>((resolve) => {
          release = () => resolve([])
        })
    )
    const { scheduler } = setup(reap)
    scheduler.start()
    await vi.advanceTimersByTimeAsync(FIRST_MS)

    scheduler.stop()
    release()
    await vi.advanceTimersByTimeAsync(EVERY_MS * 3)

    expect(reap).toHaveBeenCalledTimes(1)
  })

  it('ignores a second start while running and can start again after stop', async () => {
    const reap = vi.fn(async () => [])
    const { scheduler } = setup(reap)
    scheduler.start()
    scheduler.start()
    await vi.advanceTimersByTimeAsync(FIRST_MS)
    expect(reap).toHaveBeenCalledTimes(1)

    scheduler.stop()
    scheduler.start()
    await vi.advanceTimersByTimeAsync(FIRST_MS)
    expect(reap).toHaveBeenCalledTimes(2)
    scheduler.stop()
  })

  it('does not keep the process alive', () => {
    const { scheduler } = setup(async () => [])
    scheduler.start()
    expect(vi.getTimerCount()).toBe(1)
    scheduler.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})

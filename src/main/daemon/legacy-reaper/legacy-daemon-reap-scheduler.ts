import type { LegacyDaemonReapOutcome } from './legacy-daemon-reaper'

export const LEGACY_REAP_FIRST_DELAY_MS = 60_000
export const LEGACY_REAP_INTERVAL_MS = 5 * 60_000

export type LegacyDaemonReapSchedulerDeps = {
  reap(): Promise<LegacyDaemonReapOutcome[]>
  firstDelayMs?: number
  intervalMs?: number
  onPass?(outcomes: LegacyDaemonReapOutcome[]): void
  onError?(error: unknown): void
}

export type LegacyDaemonReapScheduler = {
  start(): void
  stop(): void
}

/** Runs one reap pass shortly after start and then on a timer; a pass never overlaps the next. */
export function createLegacyDaemonReapScheduler(
  deps: LegacyDaemonReapSchedulerDeps
): LegacyDaemonReapScheduler {
  const firstDelayMs = deps.firstDelayMs ?? LEGACY_REAP_FIRST_DELAY_MS
  const intervalMs = deps.intervalMs ?? LEGACY_REAP_INTERVAL_MS
  let timer: ReturnType<typeof setTimeout> | null = null
  let generation = 0
  let isRunning = false

  function arm(delayMs: number, owner: number): void {
    timer = setTimeout(() => void runPass(owner), delayMs)
    timer.unref?.()
  }

  async function runPass(owner: number): Promise<void> {
    timer = null
    try {
      const outcomes = await deps.reap()
      if (owner === generation) {
        deps.onPass?.(outcomes)
      }
    } catch (error) {
      if (owner === generation) {
        deps.onError?.(error)
      }
    }
    if (owner === generation) {
      arm(intervalMs, owner)
    }
  }

  return {
    start() {
      if (isRunning) {
        return
      }
      isRunning = true
      generation += 1
      arm(firstDelayMs, generation)
    },
    stop() {
      isRunning = false
      generation += 1
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
    }
  }
}

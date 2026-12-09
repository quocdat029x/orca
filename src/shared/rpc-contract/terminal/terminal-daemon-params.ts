import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const TerminalDaemonRestartSeveredParams = lazyZodSchema(() =>
  z.object({
    pid: z.number().int().positive(),
    linuxStartTicks: z.string().min(1).max(32),
    bootId: z.string().min(1).max(64)
  })
)

export const TerminalDaemonLegacyParams = lazyZodSchema(() =>
  z.object({
    quietMinutes: z.number().int().min(0).max(1440).optional()
  })
)

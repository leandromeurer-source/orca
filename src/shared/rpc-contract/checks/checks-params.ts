import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalString, requiredString } from '../rpc-param-primitives'

export const ChecksRunParams = lazyZodSchema(() =>
  z.object({
    worktree: requiredString('Missing --worktree'),
    task: OptionalString,
    from: OptionalString
  })
)

export const ChecksShowParams = lazyZodSchema(() =>
  z.object({
    worktree: OptionalString,
    task: OptionalString
  })
)

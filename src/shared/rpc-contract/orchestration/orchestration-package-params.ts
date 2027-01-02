import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalString, requiredString } from '../rpc-param-primitives'

export const PackageCreateParams = lazyZodSchema(() =>
  z.object({
    task: requiredString('Missing --task'),
    code: requiredString('Missing --code'),
    version: z.number({ error: 'Missing --version' }),
    title: requiredString('Missing --title'),
    kind: requiredString('Missing --kind'),
    rollbackPlan: requiredString('Missing --rollback-file'),
    // Not OptionalString: an empty --base must be refused, never fall back to the default.
    base: z.string().optional(),
    worktree: OptionalString,
    currentWorktree: OptionalString,
    from: OptionalString,
    run: OptionalString
  })
)

export const PackageEvalParams = lazyZodSchema(() =>
  z.object({
    package: requiredString('Missing --package'),
    result: z.enum(['PASS', 'FAIL'], { error: '--result must be PASS or FAIL' }),
    notes: requiredString('Missing --notes'),
    subject: z.string().optional(),
    from: OptionalString,
    run: OptionalString
  })
)

export const PackageListParams = lazyZodSchema(() =>
  z.object({
    task: OptionalString,
    from: OptionalString,
    run: OptionalString
  })
)

export const PackageShowParams = lazyZodSchema(() =>
  z.object({
    package: requiredString('Missing --package'),
    from: OptionalString,
    run: OptionalString
  })
)

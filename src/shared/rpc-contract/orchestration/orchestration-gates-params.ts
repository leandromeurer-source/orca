import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalFiniteNumber, OptionalString, requiredString } from '../rpc-param-primitives'

export const RunParams = lazyZodSchema(() =>
  z.object({
    spec: requiredString('Missing --spec'),
    from: OptionalString,
    pollIntervalMs: OptionalFiniteNumber,
    maxConcurrent: OptionalFiniteNumber,
    worktree: OptionalString
  })
)

export const RunStopParams = lazyZodSchema(() => z.object({}))

export const GateCreateParams = lazyZodSchema(() =>
  z.object({
    task: requiredString('Missing --task'),
    question: requiredString('Missing --question'),
    options: OptionalString,
    // Not OptionalString: an empty or mistyped value must be refused, never drop to a common gate.
    subject: z.string().optional(),
    subjectKind: z.string().optional(),
    subjectRef: z.string().optional(),
    approvalOption: z.string().optional(),
    expiresMinutes: z.number().optional(),
    from: OptionalString,
    run: OptionalString
  })
)

export const GateConsumeParams = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing --id'),
    // Exactly one of subject and package; the access rule says which is missing.
    subject: z.string().optional(),
    package: z.string().optional(),
    commit: z.string().optional(),
    from: OptionalString,
    run: OptionalString
  })
)

export const GateResolveParams = lazyZodSchema(() =>
  z.object({
    id: requiredString('Missing --id'),
    resolution: requiredString('Missing --resolution'),
    from: OptionalString,
    run: OptionalString
  })
)

export const GateListParams = lazyZodSchema(() =>
  z.object({
    task: OptionalString,
    status: z.enum(['pending', 'resolved', 'timeout']).optional(),
    from: OptionalString,
    run: OptionalString
  })
)

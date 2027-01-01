import { z } from 'zod'
import { TRAIL_ENTITIES } from '../../orchestration/event-trail'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalString } from '../rpc-param-primitives'

export const TrailParams = lazyZodSchema(() =>
  z.object({
    // Not OptionalString: an empty filter must be refused, never widen to the whole Run.
    task: z.string().min(1, 'Missing --task').optional(),
    entity: z
      .enum(TRAIL_ENTITIES, { error: `--entity must be one of ${TRAIL_ENTITIES.join(', ')}` })
      .optional(),
    after: z.number().int().positive('--after must be a positive event id').optional(),
    limit: z.number().int().positive('--limit must be a positive integer').optional(),
    from: OptionalString,
    run: OptionalString
  })
)

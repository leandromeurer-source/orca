import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalString, requiredString } from '../rpc-param-primitives'

export const AccessAddParams = lazyZodSchema(() =>
  z.object({
    project: requiredString('Missing --project'),
    alias: requiredString('Missing --alias'),
    kind: requiredString('Missing --kind'),
    purpose: requiredString('Missing --purpose'),
    level: requiredString('Missing --level'),
    owner: requiredString('Missing --owner'),
    expires: OptionalString,
    reviewOn: OptionalString
  })
)

export const AccessListParams = lazyZodSchema(() => z.object({ project: OptionalString }))

export const AccessRevokeParams = lazyZodSchema(() =>
  z.object({ id: requiredString('Missing --id') })
)

export const AccessDueParams = lazyZodSchema(() => z.object({ project: OptionalString }))

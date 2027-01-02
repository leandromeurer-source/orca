import type { AccessItemView, AccessListResult } from '../../access/access-item'

export type AccessRpcResults = {
  'access.add': { item: AccessItemView }
  'access.list': AccessListResult
  'access.due': { items: AccessItemView[] }
  'access.revoke': { item: AccessItemView }
}

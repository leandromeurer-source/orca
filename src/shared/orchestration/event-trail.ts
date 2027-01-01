export const TRAIL_ENTITIES = [
  'decision_gate',
  'change_package',
  'package_eval',
  'check_run'
] as const
export type TrailEntity = (typeof TRAIL_ENTITIES)[number]

export const TRAIL_ACTIONS = ['created', 'resolved', 'consumed', 'evaluated', 'recorded'] as const
export type TrailAction = (typeof TRAIL_ACTIONS)[number]

export const DEFAULT_TRAIL_LIMIT = 200
export const MAX_TRAIL_LIMIT = 1000

export type TrailEventView = {
  id: number
  occurredAt: string
  runId: string | null
  taskId: string | null
  actor: string | null
  entity: TrailEntity
  entityId: string
  action: TrailAction
  before: Record<string, unknown> | null
  after: Record<string, unknown>
  requestId: string | null
}

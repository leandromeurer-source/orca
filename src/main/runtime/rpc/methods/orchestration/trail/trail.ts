import {
  DEFAULT_TRAIL_LIMIT,
  MAX_TRAIL_LIMIT,
  type TrailEventView
} from '#shared/orchestration/event-trail'
import { TrailParams } from '#shared/rpc-contract/orchestration/orchestration-trail-params'
import type { OrchestrationEventRow } from '../../../../orchestration/db/orchestration-records'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { exposeUtcTimestamp } from '../../../../orchestration/db/utc-timestamp'
import { defineOrchestrationMethod } from '../access/orchestration-method-access'
import { trailAccess } from '../access/run-access-rules'

// The triggers wrote these objects with json_object.
const readSnapshot = (json: string): Record<string, unknown> => JSON.parse(json)

function view(row: OrchestrationEventRow): TrailEventView {
  return {
    id: row.id,
    occurredAt: exposeUtcTimestamp(row.occurred_at) ?? row.occurred_at,
    runId: row.run_id,
    taskId: row.task_id,
    actor: row.actor,
    entity: row.entity,
    entityId: row.entity_id,
    action: row.action,
    before: row.before_json === null ? null : readSnapshot(row.before_json),
    after: readSnapshot(row.after_json),
    requestId: row.request_id
  }
}

export const ORCHESTRATION_TRAIL_METHODS = [
  defineOrchestrationMethod({
    name: 'orchestration.trail',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: TrailParams,
    access: {
      kind: 'reads',
      caller: 'from',
      targets: { task: 'task', run: 'run' },
      collection: true,
      rule: trailAccess
    },
    handler: (params, { runtime }, { runId }) => {
      const limit = Math.min(params.limit ?? DEFAULT_TRAIL_LIMIT, MAX_TRAIL_LIMIT)
      const { eventTrail } = runtime.getOrchestrationDb()
      // An unknown cursor would read as "nothing new".
      if (params.after !== undefined && !eventTrail.hasEvent(params.after)) {
        throw new OrchestrationError('invalid_argument', `--after: no event ${params.after}.`)
      }
      const rows = eventTrail.listEvents({
        runId,
        taskId: params.task,
        entity: params.entity,
        after: params.after,
        // One extra row says whether there is more.
        limit: limit + 1
      })
      const events = rows.slice(0, limit).map(view)
      return {
        runId,
        events,
        count: events.length,
        nextAfter: rows.length > limit ? events.at(-1)!.id : null
      }
    }
  })
]

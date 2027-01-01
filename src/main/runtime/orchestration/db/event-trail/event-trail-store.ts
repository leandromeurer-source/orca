import type { TrailEntity } from '#shared/orchestration/event-trail'
import { OrchestrationStore } from '../orchestration-store'
import type { OrchestrationEventRow } from '../orchestration-records'
import { everyColumnOf } from '../row-column-lists'

const EVENT_COLUMN_LIST = everyColumnOf<OrchestrationEventRow>()([
  'id',
  'occurred_at',
  'run_id',
  'task_id',
  'actor',
  'entity',
  'entity_id',
  'action',
  'before_json',
  'after_json',
  'request_id'
])

export class EventTrailStore extends OrchestrationStore {
  /** A Run's events oldest first; `after` is the last event id already read. */
  listEvents(query: {
    runId: string
    taskId?: string
    entity?: TrailEntity
    after?: number
    limit: number
  }): OrchestrationEventRow[] {
    const rows = this.db
      .prepare(
        `SELECT ${EVENT_COLUMN_LIST} FROM orchestration_events
         WHERE run_id = ?1 AND (?2 IS NULL OR task_id = ?2) AND (?3 IS NULL OR entity = ?3)
           AND (?4 IS NULL OR (occurred_at, id) >
             (SELECT occurred_at, id FROM orchestration_events WHERE id = ?4))
         ORDER BY occurred_at, id LIMIT ?5`
      )
      .all(
        query.runId,
        query.taskId ?? null,
        query.entity ?? null,
        query.after ?? null,
        query.limit
      )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the projection names every OrchestrationEventRow column.
    return rows as OrchestrationEventRow[]
  }

  hasEvent(id: number): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM orchestration_events WHERE id = ?').get(id))
  }

  /** Whether the trail still remembers a Run, including one a reset or retention removed. */
  hasRun(runId: string): boolean {
    return Boolean(
      this.db.prepare('SELECT 1 FROM orchestration_events WHERE run_id = ? LIMIT 1').get(runId)
    )
  }
}

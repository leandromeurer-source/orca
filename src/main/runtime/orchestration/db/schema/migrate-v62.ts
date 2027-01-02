import type Database from '../../../../sqlite/sync-database'
import { installEventTrail } from '../event-trail/event-trail-schema'
import { hasColumn } from './schema-column-probes'

/** Add the append-only trail of decisions and deliveries, and who created and answered a gate. */
export function migrateV62(db: Database.Database, current: number): void {
  if (current >= 62) {
    return
  }
  for (const column of ['created_by', 'resolved_by']) {
    if (!hasColumn(db, 'decision_gates', column)) {
      db.exec(`ALTER TABLE decision_gates ADD COLUMN ${column} TEXT`)
    }
  }
  installEventTrail(db)
}

import type Database from '../../../../sqlite/sync-database'
import { CHECK_RUN_SCHEMA_SQL } from '../check-runs/check-run-schema'

/** Add the append-only record of `orca checks run`. */
export function migrateV60(db: Database.Database, current: number): void {
  if (current >= 60) {
    return
  }
  db.exec(CHECK_RUN_SCHEMA_SQL)
}

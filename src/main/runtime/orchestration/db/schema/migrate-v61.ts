import type Database from '../../../../sqlite/sync-database'
import { CHANGE_PACKAGE_SCHEMA_SQL } from '../change-packages/change-package-schema'

/** Add the append-only delivery packages and their evaluations. */
export function migrateV61(db: Database.Database, current: number): void {
  if (current >= 61) {
    return
  }
  db.exec(CHANGE_PACKAGE_SCHEMA_SQL)
}

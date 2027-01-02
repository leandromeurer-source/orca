import type Database from '../../../../sqlite/sync-database'
import { ACCESS_ITEM_SCHEMA_SQL } from '../access-items/access-item-schema'

/** Add the per-project inventory of access. */
export function migrateV63(db: Database.Database, current: number): void {
  if (current >= 63) {
    return
  }
  db.exec(ACCESS_ITEM_SCHEMA_SQL)
}

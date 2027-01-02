import type Database from '../../../../sqlite/sync-database'
import { hasColumn } from './schema-column-probes'

// Order matters: approval_option's CHECK names subject_sha256.
const DECISION_GATE_APPROVAL_COLUMNS = [
  ['subject_kind', 'TEXT'],
  ['subject_sha256', 'TEXT'],
  ['subject_ref', 'TEXT'],
  ['approval_option', 'TEXT CHECK((approval_option IS NULL) = (subject_sha256 IS NULL))'],
  ['expires_at', 'TEXT'],
  ['consumed_at', 'TEXT'],
  ['consumed_by', 'TEXT']
] as const

/** Bind a decision gate's answer to the content it approves; existing gates stay common gates. */
export function migrateV59(db: Database.Database, current: number): void {
  if (current >= 59) {
    return
  }
  for (const [column, definition] of DECISION_GATE_APPROVAL_COLUMNS) {
    if (!hasColumn(db, 'decision_gates', column)) {
      db.exec(`ALTER TABLE decision_gates ADD COLUMN ${column} ${definition}`)
    }
  }
}

import { OrchestrationStore } from '../orchestration-store'
import { OrchestrationError } from '../../orchestration-error'
import { generateId } from '../generated-id'
import { runLifecycleWriteTransaction } from '../lifecycle-write-transaction-runner'
import type { AccessItemRow } from '../orchestration-records'
import { everyColumnOf } from '../row-column-lists'

const ACCESS_ITEM_COLUMN_LIST = everyColumnOf<AccessItemRow>()([
  'id',
  'project_path',
  'alias',
  'kind',
  'purpose',
  'access_level',
  'owner',
  'status',
  'expires_on',
  'review_on',
  'created_at',
  'updated_at'
])

export type NewAccessItem = Pick<
  AccessItemRow,
  | 'project_path'
  | 'alias'
  | 'kind'
  | 'purpose'
  | 'access_level'
  | 'owner'
  | 'expires_on'
  | 'review_on'
>

const SAME_FIELDS = ['kind', 'purpose', 'access_level', 'owner', 'expires_on', 'review_on'] as const

export class AccessItemStore extends OrchestrationStore {
  /** Repeating an identical add returns the same row; any other add over a live row is refused. */
  addItem(input: NewAccessItem): AccessItemRow {
    return runLifecycleWriteTransaction(this.db, 'add_access_item', () => {
      const existing = this.findItem(input.project_path, input.alias)
      if (existing && existing.status !== 'revoked') {
        if (SAME_FIELDS.every((field) => existing[field] === input[field])) {
          return existing
        }
        throw new OrchestrationError(
          'acesso_ja_existe',
          `${input.alias} is already in this project's inventory (${existing.id}). Revoke it first to register it again.`,
          { id: existing.id }
        )
      }
      const values = [
        input.kind,
        input.purpose,
        input.access_level,
        input.owner,
        input.expires_on,
        input.review_on
      ]
      const row = existing
        ? this.db
            .prepare(
              `UPDATE access_items SET kind = ?, purpose = ?, access_level = ?, owner = ?,
                 expires_on = ?, review_on = ?, status = 'active', updated_at = datetime('now')
               WHERE id = ? RETURNING ${ACCESS_ITEM_COLUMN_LIST}`
            )
            .get(...values, existing.id)
        : this.db
            .prepare(
              `INSERT INTO access_items (id, project_path, alias, kind, purpose, access_level,
                 owner, expires_on, review_on)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               RETURNING ${ACCESS_ITEM_COLUMN_LIST}`
            )
            .get(generateId('access'), input.project_path, input.alias, ...values)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: RETURNING names every AccessItemRow column.
      return row as AccessItemRow
    })
  }

  findItem(projectPath: string, alias: string): AccessItemRow | undefined {
    const row = this.db
      .prepare(
        `SELECT ${ACCESS_ITEM_COLUMN_LIST} FROM access_items WHERE project_path = ? AND alias = ?`
      )
      .get(projectPath, alias)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the schema-pinned projection returns one AccessItemRow or undefined.
    return row as AccessItemRow | undefined
  }

  listItems(projectPath?: string): AccessItemRow[] {
    const rows = this.db
      .prepare(
        `SELECT ${ACCESS_ITEM_COLUMN_LIST} FROM access_items
         WHERE ?1 IS NULL OR project_path = ?1 ORDER BY project_path, alias`
      )
      .all(projectPath ?? null)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the projection names every AccessItemRow column.
    return rows as AccessItemRow[]
  }

  /** Revoking twice changes nothing the second time. */
  revokeItem(id: string): AccessItemRow {
    return runLifecycleWriteTransaction(this.db, 'revoke_access_item', () => {
      this.db
        .prepare(
          `UPDATE access_items SET status = 'revoked', updated_at = datetime('now')
           WHERE id = ? AND status <> 'revoked'`
        )
        .run(id)
      const row = this.db
        .prepare(`SELECT ${ACCESS_ITEM_COLUMN_LIST} FROM access_items WHERE id = ?`)
        .get(id)
      if (!row) {
        throw new OrchestrationError('acesso_nao_encontrado', `No access item ${id}.`)
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the projection names every AccessItemRow column.
      return row as AccessItemRow
    })
  }
}

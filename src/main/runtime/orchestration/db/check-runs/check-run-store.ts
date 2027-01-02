import { OrchestrationStore } from '../orchestration-store'
import { generateId } from '../generated-id'
import type { CheckRunRow } from '../orchestration-records'
import { everyColumnOf } from '../row-column-lists'

const CHECK_RUN_COLUMN_LIST = everyColumnOf<CheckRunRow>()([
  'id',
  'run_id',
  'task_id',
  'worktree',
  'commit_sha',
  'worktree_dirty',
  'checks_sha256',
  'status',
  'results_json',
  'created_at',
  'created_by'
])

export class CheckRunStore extends OrchestrationStore {
  recordCheckRun(run: Omit<CheckRunRow, 'id' | 'created_at'>): CheckRunRow {
    const row = this.db
      .prepare(
        `INSERT INTO check_runs (id, run_id, task_id, worktree, commit_sha, worktree_dirty,
           checks_sha256, status, results_json, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING ${CHECK_RUN_COLUMN_LIST}`
      )
      .get(
        generateId('check'),
        run.run_id,
        run.task_id,
        run.worktree,
        run.commit_sha,
        run.worktree_dirty,
        run.checks_sha256,
        run.status,
        run.results_json,
        run.created_by
      )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: RETURNING names every CheckRunRow column.
    return row as CheckRunRow
  }

  /** Worktree ids the task's workers were dispatched into; empty when Orca never placed one. */
  taskWorktreeIds(taskId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT w.worktree_id AS id FROM worker_dispatches w
         JOIN dispatch_contexts d ON d.id = w.dispatch_id
         WHERE d.task_id = ? AND w.worktree_id IS NOT NULL`
      )
      .all(taskId)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the query selects one non-null TEXT column.
    return (rows as { id: string }[]).map((row) => row.id)
  }

  /** Newest first: a later red or dirty run of the same commit outranks an older PASS. */
  latestCheckRunForCommit(commitSha: string): CheckRunRow | undefined {
    const row = this.db
      .prepare(
        `SELECT ${CHECK_RUN_COLUMN_LIST} FROM check_runs WHERE commit_sha = ?
         ORDER BY rowid DESC LIMIT 1`
      )
      .get(commitSha)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The schema-pinned projection returns one CheckRunRow or undefined.
    return row as CheckRunRow | undefined
  }

  latestCheckRun(filter: { worktree?: string; taskId?: string }): CheckRunRow | undefined {
    const row = this.db
      .prepare(
        `SELECT ${CHECK_RUN_COLUMN_LIST} FROM check_runs
         WHERE (?1 IS NULL OR worktree = ?1) AND (?2 IS NULL OR task_id = ?2)
         ORDER BY rowid DESC LIMIT 1`
      )
      .get(filter.worktree ?? null, filter.taskId ?? null)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The schema-pinned projection returns one CheckRunRow or undefined.
    return row as CheckRunRow | undefined
  }
}

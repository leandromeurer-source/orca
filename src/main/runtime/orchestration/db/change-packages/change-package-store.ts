import { MAX_PACKAGE_VERSION_STEP } from '#shared/orchestration/change-package'
import { OrchestrationStore } from '../orchestration-store'
import { OrchestrationError } from '../../orchestration-error'
import { generateId } from '../generated-id'
import { runLifecycleWriteTransaction } from '../lifecycle-write-transaction-runner'
import type { ChangePackageRow, PackageEvalRow } from '../orchestration-records'
import { everyColumnOf } from '../row-column-lists'

const CHANGE_PACKAGE_COLUMN_LIST = everyColumnOf<ChangePackageRow>()([
  'id',
  'run_id',
  'task_id',
  'code',
  'version',
  'kind',
  'title',
  'base_sha',
  'commit_sha',
  'content_sha256',
  'checks_json',
  'rollback_plan',
  'tier',
  'tier_reasons_json',
  'worktree',
  'repository_id',
  'proposed_by',
  'proposer_pane_key',
  'created_at'
])

const PACKAGE_EVAL_COLUMN_LIST = everyColumnOf<PackageEvalRow>()([
  'id',
  'package_id',
  'package_sha256',
  'reviewer',
  'result',
  'notes',
  'check_run_id',
  'created_at'
])

export type NewChangePackage = Omit<ChangePackageRow, 'id' | 'created_at'>

export class ChangePackageStore extends OrchestrationStore {
  createPackage(
    input: NewChangePackage,
    /** Runs in the insert's transaction, so a receipt never exists without its package. */
    record?: (row: ChangePackageRow) => void
  ): ChangePackageRow {
    return runLifecycleWriteTransaction(this.db, 'create_change_package', () => {
      this.refuseDuplicate(input.code, input.version)
      this.refuseForeignCode(input)
      const row = this.db
        .prepare(
          `INSERT INTO change_packages (id, run_id, task_id, code, version, kind, title, base_sha,
             commit_sha, content_sha256, checks_json, rollback_plan, worktree, repository_id,
             proposed_by, proposer_pane_key, tier, tier_reasons_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           RETURNING ${CHANGE_PACKAGE_COLUMN_LIST}`
        )
        .get(
          generateId('pkg'),
          input.run_id,
          input.task_id,
          input.code,
          input.version,
          input.kind,
          input.title,
          input.base_sha,
          input.commit_sha,
          input.content_sha256,
          input.checks_json,
          input.rollback_plan,
          input.worktree,
          input.repository_id,
          input.proposed_by,
          input.proposer_pane_key,
          input.tier,
          input.tier_reasons_json
        )
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: RETURNING names every ChangePackageRow column.
      const created = row as ChangePackageRow
      record?.(created)
      return created
    })
  }

  refuseDuplicate(code: string, version: number): void {
    const existing = this.db
      .prepare('SELECT id FROM change_packages WHERE code = ? AND version = ?')
      .get(code, version)
    if (existing) {
      throw new OrchestrationError(
        'pacote_ja_existe',
        `Package ${code} version ${version} already exists. A package is never changed: use the next version.`,
        { code, version }
      )
    }
  }

  /** One code belongs to one repository, and versions advance in small steps: otherwise another
   *  project could supersede every version a code will ever have. */
  private refuseForeignCode(input: NewChangePackage): void {
    const row = this.db
      .prepare(
        `SELECT COALESCE(MAX(version), 0) AS latest, COALESCE(SUM(repository_id <> ?), 0) AS others
         FROM change_packages WHERE code = ?`
      )
      .get(input.repository_id, input.code)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: one row of two INTEGER aggregates.
    const { latest, others } = row as { latest: number; others: number }
    if (others > 0) {
      throw new OrchestrationError(
        'codigo_de_outro_repositorio',
        `Code ${input.code} belongs to another repository. Use another code.`,
        { code: input.code }
      )
    }
    if (input.version > latest + MAX_PACKAGE_VERSION_STEP) {
      throw new OrchestrationError(
        'versao_fora_do_intervalo',
        `--version of ${input.code} must be at most ${latest + MAX_PACKAGE_VERSION_STEP}.`,
        { code: input.code, latest }
      )
    }
  }

  getPackage(id: string): ChangePackageRow | undefined {
    const row = this.db
      .prepare(`SELECT ${CHANGE_PACKAGE_COLUMN_LIST} FROM change_packages WHERE id = ?`)
      .get(id)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the schema-pinned projection returns one ChangePackageRow or undefined.
    return row as ChangePackageRow | undefined
  }

  hasRunPackageWithHash(runId: string, contentSha256: string): boolean {
    return Boolean(
      this.db
        .prepare('SELECT 1 FROM change_packages WHERE content_sha256 = ? AND run_id = ?')
        .get(contentSha256, runId)
    )
  }

  listPackages(runId: string, taskId?: string): ChangePackageRow[] {
    const rows = this.db
      .prepare(
        `SELECT ${CHANGE_PACKAGE_COLUMN_LIST} FROM change_packages
         WHERE run_id = ?1 AND (?2 IS NULL OR task_id = ?2) ORDER BY rowid`
      )
      .all(runId, taskId ?? null)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the projection names every ChangePackageRow column.
    return rows as ChangePackageRow[]
  }

  newerVersion(code: string, version: number): number | null {
    const row = this.db
      .prepare('SELECT MAX(version) AS version FROM change_packages WHERE code = ? AND version > ?')
      .get(code, version)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: one INTEGER-or-NULL aggregate.
    return (row as { version: number | null }).version
  }

  getEval(packageId: string): PackageEvalRow | undefined {
    const row = this.db
      .prepare(`SELECT ${PACKAGE_EVAL_COLUMN_LIST} FROM package_evals WHERE package_id = ?`)
      .get(packageId)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the schema-pinned projection returns one PackageEvalRow or undefined.
    return row as PackageEvalRow | undefined
  }

  /** The first evaluation of a package stands: a later one gets it back unchanged. */
  recordEval(
    input: Omit<PackageEvalRow, 'id' | 'created_at'>,
    record?: (row: PackageEvalRow, repeated: boolean) => void
  ): { row: PackageEvalRow; repeated: boolean } {
    return runLifecycleWriteTransaction(this.db, 'record_package_eval', () => {
      const existing = this.getEval(input.package_id)
      const row =
        existing ??
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: RETURNING names every PackageEvalRow column.
        (this.db
          .prepare(
            `INSERT INTO package_evals (id, package_id, package_sha256, reviewer, result, notes,
               check_run_id)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             RETURNING ${PACKAGE_EVAL_COLUMN_LIST}`
          )
          .get(
            generateId('eval'),
            input.package_id,
            input.package_sha256,
            input.reviewer,
            input.result,
            input.notes,
            input.check_run_id
          ) as PackageEvalRow)
      record?.(row, existing !== undefined)
      return { row, repeated: existing !== undefined }
    })
  }
}

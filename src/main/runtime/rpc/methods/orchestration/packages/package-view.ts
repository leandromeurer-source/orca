import type {
  ChangePackageView,
  PackageChecks,
  PackageEvalView
} from '#shared/orchestration/change-package'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type {
  ChangePackageRow,
  PackageEvalRow
} from '../../../../orchestration/db/orchestration-records'
import { exposeUtcTimestamp } from '../../../../orchestration/db/utc-timestamp'

export function packageEvalView(row: PackageEvalRow): PackageEvalView {
  return {
    id: row.id,
    packageId: row.package_id,
    packageSha256: row.package_sha256,
    reviewer: row.reviewer,
    result: row.result,
    notes: row.notes,
    checkRunId: row.check_run_id,
    createdAt: exposeUtcTimestamp(row.created_at) ?? row.created_at
  }
}

export function changePackageView(db: OrchestrationDb, row: ChangePackageRow): ChangePackageView {
  const evaluation = db.changePackages.getEval(row.id)
  return {
    id: row.id,
    runId: row.run_id,
    taskId: row.task_id,
    code: row.code,
    version: row.version,
    kind: row.kind,
    title: row.title,
    baseSha: row.base_sha,
    commitSha: row.commit_sha,
    contentSha256: row.content_sha256,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only package-create writes this column, and rows are immutable.
    checks: JSON.parse(row.checks_json) as PackageChecks,
    rollbackPlan: row.rollback_plan,
    tier: row.tier,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: package-create writes a list of strings; older rows are null.
    tierReasons: row.tier_reasons_json ? (JSON.parse(row.tier_reasons_json) as string[]) : null,
    proposedBy: row.proposed_by,
    createdAt: exposeUtcTimestamp(row.created_at) ?? row.created_at,
    supersededBy: db.changePackages.newerVersion(row.code, row.version),
    eval: evaluation ? packageEvalView(evaluation) : null
  }
}

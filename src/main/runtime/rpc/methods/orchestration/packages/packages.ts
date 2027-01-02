import type { ChangePackageView, PackageEvalView } from '#shared/orchestration/change-package'
import {
  PackageCreateParams,
  PackageEvalParams,
  PackageListParams,
  PackageShowParams
} from '#shared/rpc-contract/orchestration/orchestration-package-params'
import {
  packageWorktreeSelector,
  readPackageSource,
  requirePassEvidence
} from '../../../../packages/package-rules'
import { normalizeSubjectHash } from '../../../../orchestration/db/decision-gates/decision-gate-approval'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { defineOrchestrationMethod } from '../access/orchestration-method-access'
import { inspectedRunAccess } from '../access/run-access-rules'
import { packageCreateAccess, packageEvalAccess, packageShowAccess } from './package-access'
import { changePackageView, packageEvalView } from './package-view'

const MAX_NOTES_CHARS = 8_000

export const ORCHESTRATION_PACKAGE_METHODS = [
  defineOrchestrationMethod({
    name: 'orchestration.packageCreate',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: PackageCreateParams,
    access: {
      kind: 'localOnly',
      caller: 'from',
      targets: { task: 'task', run: 'run' },
      rule: packageCreateAccess
    },
    handler: async (
      params,
      { runtime, recordMutationReceipt },
      { task, caller, kind }
    ): Promise<{ package: ChangePackageView }> => {
      const source = await readPackageSource(runtime, {
        taskId: task.id,
        selector: packageWorktreeSelector(runtime, task.id, params),
        base: params.base,
        kind
      })
      const db = runtime.getOrchestrationDb()
      let receipt: { package: ChangePackageView } | undefined
      const row = db.changePackages.createPackage(
        {
          ...source,
          run_id: task.run_id,
          task_id: task.id,
          code: params.code,
          version: params.version,
          kind,
          title: params.title.trim(),
          rollback_plan: params.rollbackPlan,
          proposed_by: caller.address,
          proposer_pane_key: caller.paneKey
        },
        (created) => {
          receipt = { package: changePackageView(db, created) }
          recordMutationReceipt?.(receipt)
        }
      )
      return receipt ?? { package: changePackageView(db, row) }
    }
  }),

  defineOrchestrationMethod({
    name: 'orchestration.packageEval',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: PackageEvalParams,
    access: {
      kind: 'localOnly',
      caller: 'from',
      targets: {},
      rule: packageEvalAccess
    },
    handler: async (
      params,
      { runtime, recordMutationReceipt },
      { pkg, caller }
    ): Promise<{ eval: PackageEvalView; repeated: boolean }> => {
      if (
        params.subject !== undefined &&
        normalizeSubjectHash(params.subject) !== pkg.content_sha256
      ) {
        throw new OrchestrationError(
          'conteudo_mudou',
          `--subject does not match the hash of package ${pkg.id}.`
        )
      }
      if (params.notes.length > MAX_NOTES_CHARS) {
        throw new OrchestrationError(
          'invalid_argument',
          `--notes is limited to ${MAX_NOTES_CHARS} characters.`
        )
      }
      const db = runtime.getOrchestrationDb()
      const existing = db.changePackages.getEval(pkg.id)
      const checkRunId =
        !existing && params.result === 'PASS' ? await requirePassEvidence(runtime, pkg) : null
      let receipt: { eval: PackageEvalView; repeated: boolean } | undefined
      const recorded = db.changePackages.recordEval(
        {
          package_id: pkg.id,
          package_sha256: pkg.content_sha256,
          reviewer: caller.address,
          result: params.result,
          notes: params.notes,
          check_run_id: checkRunId
        },
        (row, repeated) => {
          receipt = { eval: packageEvalView(row), repeated }
          recordMutationReceipt?.(receipt)
        }
      )
      return receipt ?? { eval: packageEvalView(recorded.row), repeated: recorded.repeated }
    }
  }),

  defineOrchestrationMethod({
    name: 'orchestration.packageList',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: PackageListParams,
    access: {
      kind: 'reads',
      caller: 'from',
      targets: { task: 'task', run: 'run' },
      collection: true,
      rule: inspectedRunAccess
    },
    handler: (params, { runtime }, { run }) => {
      const db = runtime.getOrchestrationDb()
      const packages = db.changePackages
        .listPackages(run.id, params.task)
        .map((row) => changePackageView(db, row))
      return { runId: run.id, packages, count: packages.length }
    }
  }),

  defineOrchestrationMethod({
    name: 'orchestration.packageShow',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: PackageShowParams,
    access: {
      kind: 'localOnly',
      caller: 'from',
      targets: {},
      rule: packageShowAccess
    },
    handler: (_params, { runtime }, { pkg }): { package: ChangePackageView } => ({
      package: changePackageView(runtime.getOrchestrationDb(), pkg)
    })
  })
]

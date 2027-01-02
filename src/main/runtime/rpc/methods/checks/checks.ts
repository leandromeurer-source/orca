import type { ChecksRunResult } from '#shared/checks/check-run'
import { ChecksRunParams, ChecksShowParams } from '#shared/rpc-contract/checks/checks-params'
import {
  checkPlace,
  requireChecksApproval,
  requireTaskCoordinator,
  requireTaskWorktree
} from '../../../checks/check-admission'
import {
  checkRunView,
  readDeclaredChecks,
  runRepositoryChecks
} from '../../../checks/repository-checks'
import { defineMethod, notShared } from '../../core'

export const CHECKS_METHODS = [
  defineMethod({
    name: 'checks.run',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: ChecksRunParams,
    handler: async (params, context): Promise<ChecksRunResult> => {
      const { runtime, signal, orchestrationCaller } = context
      const task = params.task ? requireTaskCoordinator(context, params) : undefined
      const { workspace, place } = await checkPlace(runtime, params.worktree)
      if (task) {
        requireTaskWorktree(runtime, task.id, workspace)
      }
      const declared = await readDeclaredChecks(place)
      if (declared.checks.length === 0) {
        return { run: null }
      }
      await requireChecksApproval(runtime, workspace.repo, place, declared.checks)
      const result = await runRepositoryChecks(declared, { ...place, signal })
      const row = runtime.getOrchestrationDb().checkRuns.recordCheckRun({
        ...result,
        run_id: task?.run_id ?? null,
        task_id: task?.id ?? null,
        worktree: place.cwd,
        created_by: orchestrationCaller?.address ?? params.from ?? 'cli'
      })
      return { run: checkRunView(row) }
    }
  }),

  defineMethod({
    name: 'checks.show',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: ChecksShowParams,
    handler: async (params, { runtime }): Promise<ChecksRunResult> => {
      if (!params.worktree && !params.task) {
        throw new Error('Name a workspace or a task.')
      }
      const worktree = params.worktree
        ? (await runtime.parts.catalog.showTerminalWorkspaceLaunchScope(params.worktree)).path
        : undefined
      const row = runtime
        .getOrchestrationDb()
        .checkRuns.latestCheckRun({ worktree, taskId: params.task })
      return { run: row ? checkRunView(row) : null }
    }
  })
]

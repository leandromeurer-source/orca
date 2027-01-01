import type { ChecksRunResult } from '../../../../../shared/checks/check-run'
import {
  ChecksRunParams,
  ChecksShowParams
} from '../../../../../shared/rpc-contract/checks/checks-params'
import { splitWorktreeId } from '../../../../../shared/worktree/id'
import { areWorktreePathsEqual } from '../../../../git/worktrees/catalog/worktree-path-comparison'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import {
  checkRunView,
  readDeclaredChecks,
  runRepositoryChecks
} from '../../../checks/repository-checks'
import { defineMethod, notShared } from '../../core'

/** Where the selected workspace's files are, refused when this host cannot run commands there. */
async function checkPlace(runtime: OrcaRuntimeService, selector: string) {
  const workspace = await runtime.showTerminalWorkspaceLaunchScope(selector)
  if (workspace.connectionId) {
    throw new Error(
      'Checks cannot run in an SSH project yet. Run them on an Orca server that holds the files.'
    )
  }
  const [git] = workspace.repo
    ? runtime.parts.catalog.getLocalGitExecutionOptionArgs(workspace.repo)
    : []
  return { cwd: workspace.path, runtimeTarget: git }
}

function requireTask(runtime: OrcaRuntimeService, taskId: string) {
  const task = runtime.getOrchestrationDb().tasks.getTask(taskId)
  if (!task) {
    throw new Error(`Task not found: ${taskId}`)
  }
  return task
}

/** A PASS from some other checkout must not be filed as this task's evidence. */
function requireTaskWorktree(runtime: OrcaRuntimeService, taskId: string, cwd: string): void {
  const placed = runtime
    .getOrchestrationDb()
    .checkRuns.taskWorktreeIds(taskId)
    .flatMap((id) => splitWorktreeId(id)?.worktreePath ?? [])
  if (placed.length > 0 && !placed.some((path) => areWorktreePathsEqual(path, cwd))) {
    throw new Error(`Task ${taskId} runs in ${placed.join(', ')}, not in ${cwd}.`)
  }
}

export const CHECKS_METHODS = [
  defineMethod({
    name: 'checks.run',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: ChecksRunParams,
    handler: async (params, { runtime, signal }): Promise<ChecksRunResult> => {
      const place = await checkPlace(runtime, params.worktree)
      const task = params.task ? requireTask(runtime, params.task) : undefined
      if (task) {
        requireTaskWorktree(runtime, task.id, place.cwd)
      }
      const checks = await readDeclaredChecks(place)
      if (checks.length === 0) {
        return { run: null }
      }
      const result = await runRepositoryChecks(checks, { ...place, signal })
      const row = runtime.getOrchestrationDb().checkRuns.recordCheckRun({
        ...result,
        run_id: task?.run_id ?? null,
        task_id: task?.id ?? null,
        worktree: place.cwd,
        created_by: params.from ?? 'cli'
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
        ? (await runtime.showTerminalWorkspaceLaunchScope(params.worktree)).path
        : undefined
      const row = runtime
        .getOrchestrationDb()
        .checkRuns.latestCheckRun({ worktree, taskId: params.task })
      return { run: row ? checkRunView(row) : null }
    }
  })
]

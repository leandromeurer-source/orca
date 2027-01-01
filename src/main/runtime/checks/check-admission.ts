import { canUseRepoWideTrust } from '#shared/workspace-setup/hooks/orca-hook-trust-entries'
import type { OrcaCheck } from '#shared/workspace-setup/orca-yaml-hook-types'
import { splitWorktreeIdForFilesystem } from '#shared/worktree/id'
import { getDefaultBaseRefAsync } from '../../git/refs/resolution/repo-default-base-ref'
import { areWorktreePathsEqual } from '../../git/worktrees/catalog/worktree-path-comparison'
import { readUnattendedSetupTrustContext } from '../../workspace-hooks/effective-hook-config'
import { resolveRunScope } from '../rpc/methods/orchestration/runs/run-scope'
import type { RpcContext } from '../rpc/core'
import type { OrcaRuntimeService } from '../orca-runtime'
import { hashChecks, readChecksAtRef } from './repository-checks'
import type { CheckPlace } from './run-check-command'

type Workspace = Awaited<ReturnType<OrcaRuntimeService['showTerminalWorkspaceLaunchScope']>>

/** Where the selected workspace's files are, refused when one checkout here cannot answer for it. */
export async function checkPlace(
  runtime: OrcaRuntimeService,
  selector: string
): Promise<{ workspace: Workspace; place: CheckPlace }> {
  const workspace = await runtime.showTerminalWorkspaceLaunchScope(selector)
  if (workspace.connectionId) {
    throw new Error(
      'Checks cannot run in an SSH project yet. Run them on an Orca server that holds the files.'
    )
  }
  if (workspace.repo && !workspace.folderWorkspace) {
    const managed = await runtime.showManagedTerminalWorkspace(selector)
    if (managed.taskFolderRoot) {
      throw new Error(
        'This workspace spans several repositories, and checks cannot answer for all of them yet.'
      )
    }
  }
  const [git] = workspace.repo
    ? runtime.parts.catalog.getLocalGitExecutionOptionArgs(workspace.repo)
    : []
  return { workspace, place: { cwd: workspace.path, runtimeTarget: git } }
}

/** A task's evidence is filed by whoever coordinates its Run, as its gates are. */
export function requireTaskCoordinator(
  context: RpcContext,
  params: { task?: string; from?: string }
) {
  const { runtime, orchestrationCaller } = context
  const task = runtime.getOrchestrationDb().tasks.getTask(params.task ?? '')
  if (!task) {
    throw new Error(`Task not found: ${params.task}`)
  }
  resolveRunScope(runtime, {
    runId: task.run_id,
    callerTerminalHandle: orchestrationCaller?.address ?? params.from,
    requireCurrentConsumer: true,
    legacyCoordinatorRunId: context.legacyCoordinatorRunId,
    callerEvidence: context.orchestrationCompatibilityEvidence,
    callerSession: orchestrationCaller
  })
  return task
}

/** A PASS from some other checkout must not be filed as this task's evidence. */
export function requireTaskWorktree(
  runtime: OrcaRuntimeService,
  taskId: string,
  workspace: Pick<Workspace, 'id' | 'path'>
): void {
  const placed = runtime.getOrchestrationDb().checkRuns.taskWorktreeIds(taskId)
  const here = placed.some((id) => {
    const path = splitWorktreeIdForFilesystem(id)?.worktreePath
    return id === workspace.id || (!!path && areWorktreePathsEqual(path, workspace.path))
  })
  if (placed.length > 0 && !here) {
    throw new Error(`Task ${taskId} runs in ${placed.join(', ')}, not in ${workspace.path}.`)
  }
}

/** Checks run without the setup prompt: only for a trusted repository, or the base branch's list. */
export async function requireChecksApproval(
  runtime: OrcaRuntimeService,
  repo: Workspace['repo'],
  place: CheckPlace,
  checks: readonly OrcaCheck[]
): Promise<void> {
  let base: string | null = null
  if (repo) {
    const trust = readUnattendedSetupTrustContext(runtime)
    if (
      trust?.trustedOrcaHooks &&
      canUseRepoWideTrust(trust.trustedOrcaHooks, trust.repos ?? [repo], repo.id)
    ) {
      return
    }
    const wslDistro = place.runtimeTarget?.wslDistro ?? undefined
    base = repo.worktreeBaseRef || (await getDefaultBaseRefAsync(place.cwd, { wslDistro }))
    const approved = base ? await readChecksAtRef(place, base) : null
    if (approved && hashChecks(approved) === hashChecks(checks)) {
      return
    }
  }
  throw new Error(
    `These checks are not approved to run: their list is not the one on ${base ?? 'a known base branch'}. Review them, then choose Always trust for this repository's orca.yaml commands.`
  )
}

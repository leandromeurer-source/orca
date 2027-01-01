import { formatOrcaSessionAddress } from '#shared/agent-session/identity/orca-session-address'
import { splitWorktreeIdForFilesystem } from '#shared/worktree/id'
import { areWorktreePathsEqual } from '../../../../../git/worktrees/catalog/worktree-path-comparison'
import {
  MAX_PACKAGE_ROLLBACK_CHARS,
  PACKAGE_KINDS,
  type PackageKind
} from '#shared/orchestration/change-package'
import { sessionCallerOf } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { isSelfCreatedDispatch } from '../../../../orchestration/db/dispatch-creator-evaluation'
import type {
  ChangePackageRow,
  DispatchContextRow,
  RunRow,
  TaskRow
} from '../../../../orchestration/db/orchestration-records'
import { isEquivalentPaneKey } from '../../../../orchestration/db/pane-key-match'
import { taskNotFoundError } from '../../../../orchestration/coordinator/dispatch/task-dispatch-refusal'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { resolveWorkerReporterIdentity } from '../../../../orchestration/workers/reports/reminted-worker-reporter'
import { assertLifecycleCallerIsNotAnotherParty } from '../messaging/lifecycle-caller-fence'
import type { OrchestrationAccessRuleInput } from '../access/orchestration-method-access'
import type { GateApproval } from '../../../../orchestration/db/decision-gates/decision-gate-approval'
import { coordinatedRunAccess } from '../access/run-access-rules'
import { assertCallerHandleMatchesEvidence } from '../runs/run-scope'

const PACKAGE_CODE_RE = /^[A-Za-z0-9._-]{1,64}$/
const MAX_TITLE_CHARS = 200

/** Who is calling, by every name it can be recognized by. */
export type PackageCaller = {
  address: string
  paneKey: string | null
  sessionId: string | null
}

type Participant = { caller: PackageCaller; workerTaskId: string | null }

type RunInput = OrchestrationAccessRuleInput<unknown>

function packageCaller({ ctx, caller }: RunInput, paneKey: string | null): PackageCaller {
  const session = sessionCallerOf(ctx.orchestrationCaller)
  const address = session?.address ?? caller
  if (!address) {
    throw new OrchestrationError('forbidden', 'A package needs an identified caller.')
  }
  return {
    address,
    paneKey: paneKey ?? session?.paneKey ?? ctx.runtime.getTerminalPaneKey(address) ?? null,
    sessionId: session?.orcaSessionId ?? null
  }
}

/** Who `--from` is, refused when this terminal is attested as someone else. A handle reissued by a
 *  restart is attested under its new name. Null for a session, which the host identifies itself. */
function ownReporter({ ctx, caller }: RunInput) {
  const from = caller ?? ctx.orchestrationCaller?.address
  if (!from) {
    return null
  }
  const reporter = resolveWorkerReporterIdentity(ctx.runtime, ctx.runtime.getOrchestrationDb(), {
    from,
    authority: ctx.orchestrationCompatibilityCallerAuthority,
    sessionCaller: ctx.orchestrationCaller,
    evidence: ctx.orchestrationCompatibilityEvidence,
    candidateDispatchId: undefined
  })
  if (!ctx.orchestrationCaller) {
    assertCallerHandleMatchesEvidence(
      ctx.runtime,
      reporter.recovered?.handle ?? from,
      ctx.orchestrationCompatibilityEvidence
    )
  }
  return { from, reporter }
}

/** The Run's coordinator, or a worker running one of its tasks. */
function runParticipant(input: RunInput, runId: string): Participant {
  let refusal: unknown
  try {
    coordinatedRunAccess({ ...input, params: { run: runId } })
    return { caller: packageCaller(input, null), workerTaskId: null }
  } catch (error) {
    refusal = error
  }
  const own = ownReporter(input)
  if (!own) {
    throw refusal
  }
  const { from, reporter } = own
  const paneKey = reporter.paneKey ?? undefined
  if (!input.ctx.orchestrationCaller) {
    assertLifecycleCallerIsNotAnotherParty(input.ctx.runtime, {
      from,
      fromPaneKey: paneKey,
      evidence: input.ctx.orchestrationCompatibilityEvidence
    })
  }
  const db = input.ctx.runtime.getOrchestrationDb()
  const dispatch = db.dispatchLookup.getActiveDispatchForIdentity(from, paneKey)
  if (!dispatch || isSelfCreatedDispatch(dispatch) || dispatch.run_id !== runId) {
    throw refusal
  }
  return { caller: packageCaller(input, reporter.paneKey), workerTaskId: dispatch.task_id }
}

function ran(dispatch: DispatchContextRow, caller: PackageCaller): boolean {
  const sessionAddress = dispatch.assignee_orca_session_id
    ? formatOrcaSessionAddress(dispatch.assignee_orca_session_id)
    : null
  return (
    dispatch.assignee_handle === caller.address ||
    sessionAddress === caller.address ||
    (caller.sessionId !== null && dispatch.assignee_orca_session_id === caller.sessionId) ||
    (caller.paneKey !== null &&
      dispatch.assignee_pane_key !== null &&
      isEquivalentPaneKey(dispatch.assignee_pane_key, caller.paneKey))
  )
}

/** An unplaced worktree cannot be ruled out. */
function mayBeSameWorktree(id: string | null, packaged: string): boolean {
  const path = id ? splitWorktreeIdForFilesystem(id)?.worktreePath : undefined
  const target = splitWorktreeIdForFilesystem(packaged)?.worktreePath
  return !id || id === packaged || (!!path && !!target && areWorktreePathsEqual(path, target))
}

/** Work done in the package's worktree before it was packaged may be part of it, whatever the task. */
function workedInItsWorktree(
  input: RunInput,
  pkg: ChangePackageRow,
  caller: PackageCaller
): boolean {
  return input.ctx.runtime
    .getOrchestrationDb()
    .dispatches.listDispatchesBefore(pkg.created_at)
    .some(
      (dispatch) =>
        ran(dispatch, caller) &&
        mayBeSameWorktree(
          dispatch.worktree_id ?? input.ctx.runtime.getTerminalWorktreeIdForHandle(caller.address),
          pkg.worktree
        )
    )
}

/** Neither whoever proposed the package nor anyone who worked on its content may judge it. */
function requireIndependentReviewer(
  input: RunInput,
  pkg: ChangePackageRow,
  caller: PackageCaller
): void {
  const proposed =
    pkg.proposed_by === caller.address ||
    (caller.paneKey !== null &&
      pkg.proposer_pane_key !== null &&
      isEquivalentPaneKey(pkg.proposer_pane_key, caller.paneKey))
  const worked = input.ctx.runtime
    .getOrchestrationDb()
    .dispatches.listDispatchesForTask(pkg.task_id)
    .some((dispatch) => ran(dispatch, caller))
  const why = proposed
    ? 'proposed this package'
    : worked
      ? 'worked on its task'
      : workedInItsWorktree(input, pkg, caller)
        ? 'worked in its worktree before it was packaged'
        : null
  if (why) {
    throw new OrchestrationError(
      'revisor_nao_independente',
      `${caller.address} ${why}; someone else has to evaluate it.`,
      { packageId: pkg.id }
    )
  }
}

export type PackageCreateGrant = {
  task: TaskRow
  caller: PackageCaller
  kind: PackageKind
}

export function packageCreateAccess(
  input: OrchestrationAccessRuleInput<{
    task: string
    code: string
    version: number
    title: string
    kind: string
    rollbackPlan: string
    from?: string
    run?: string
  }>
): PackageCreateGrant {
  const { params } = input
  const invalid = (message: string) => new OrchestrationError('invalid_argument', message)
  const kind = PACKAGE_KINDS.find((candidate) => candidate === params.kind)
  if (!kind) {
    throw invalid(`Invalid --kind: expected one of ${PACKAGE_KINDS.join(', ')}.`)
  }
  if (!PACKAGE_CODE_RE.test(params.code)) {
    throw invalid('Invalid --code: 1-64 letters, numbers, dots, hyphens or underscores.')
  }
  if (!Number.isSafeInteger(params.version) || params.version < 1) {
    throw invalid('--version must be a positive whole number.')
  }
  if (!params.title.trim() || params.title.length > MAX_TITLE_CHARS) {
    throw invalid(`--title is required and limited to ${MAX_TITLE_CHARS} characters.`)
  }
  if (!params.rollbackPlan.trim() || params.rollbackPlan.length > MAX_PACKAGE_ROLLBACK_CHARS) {
    throw invalid(
      `--rollback-file must hold a plan of at most ${MAX_PACKAGE_ROLLBACK_CHARS} characters.`
    )
  }
  const task = input.ctx.runtime.getOrchestrationDb().tasks.getTask(params.task)
  if (!task) {
    throw taskNotFoundError(`Task not found: ${params.task}`, { taskId: params.task })
  }
  const { caller, workerTaskId } = runParticipant(input, task.run_id)
  if (workerTaskId !== null && workerTaskId !== task.id) {
    throw new OrchestrationError(
      'forbidden',
      'Only the coordinator or the worker of the task may package it.'
    )
  }
  input.ctx.runtime.getOrchestrationDb().changePackages.refuseDuplicate(params.code, params.version)
  return { task, caller, kind }
}

function packageNotFound(id: string): OrchestrationError {
  return new OrchestrationError('pacote_nao_encontrado', `Package not found: ${id}`)
}

/** A missing package and another Run's package are refused alike, so neither can be probed. */
function readablePackage(input: RunInput, id: string) {
  // Checked first, so the identity refusal says nothing about the package.
  ownReporter(input)
  const pkg = input.ctx.runtime.getOrchestrationDb().changePackages.getPackage(id)
  if (!pkg) {
    throw packageNotFound(id)
  }
  try {
    return { pkg, caller: runParticipant(input, pkg.run_id).caller }
  } catch {
    throw packageNotFound(id)
  }
}

export function packageShowAccess(
  input: OrchestrationAccessRuleInput<{ package: string; from?: string }>
): { pkg: ChangePackageRow } {
  return { pkg: readablePackage(input, input.params.package).pkg }
}

export function packageEvalAccess(
  input: OrchestrationAccessRuleInput<{ package: string; from?: string }>
): { pkg: ChangePackageRow; caller: PackageCaller } {
  const { pkg, caller } = readablePackage(input, input.params.package)
  requireIndependentReviewer(input, pkg, caller)
  return { pkg, caller }
}

/** A gate consumed for a package must belong to the package's Run. */
export function requireRunPackage(input: RunInput, run: RunRow, id: string): ChangePackageRow {
  const pkg = input.ctx.runtime.getOrchestrationDb().changePackages.getPackage(id)
  if (!pkg || pkg.run_id !== run.id) {
    throw packageNotFound(id)
  }
  return pkg
}

/** A gate approves a package only by naming it: the id is what is spent, never a bare hash. */
export function requireGateBinding(input: RunInput, task: TaskRow, approval: GateApproval): void {
  const packages = input.ctx.runtime.getOrchestrationDb().changePackages
  if (approval.kind === 'package') {
    const pkg = approval.ref ? packages.getPackage(approval.ref) : undefined
    if (
      !pkg ||
      pkg.run_id !== task.run_id ||
      pkg.task_id !== task.id ||
      pkg.content_sha256 !== approval.sha256
    ) {
      throw new OrchestrationError(
        'invalid_argument',
        '--subject-kind package needs --subject-ref naming a package of this task, and --subject equal to its hash.'
      )
    }
  } else if (packages.hasRunPackageWithHash(task.run_id, approval.sha256)) {
    throw new OrchestrationError(
      'invalid_argument',
      '--subject is the hash of a package: use --subject-kind package --subject-ref <packageId>.'
    )
  }
}

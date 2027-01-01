import { formatOrcaSessionAddress } from '#shared/agent-session/identity/orca-session-address'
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
import { coordinatedRunAccess } from '../access/run-access-rules'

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

/** The Run's coordinator, or a worker running one of its tasks. */
function runParticipant(input: RunInput, runId: string): Participant {
  let refusal: unknown
  try {
    coordinatedRunAccess({ ...input, params: { run: runId } })
    return { caller: packageCaller(input, null), workerTaskId: null }
  } catch (error) {
    refusal = error
  }
  const db = input.ctx.runtime.getOrchestrationDb()
  const from = input.caller ?? input.ctx.orchestrationCaller?.address
  if (!from) {
    throw refusal
  }
  const reporter = resolveWorkerReporterIdentity(input.ctx.runtime, db, {
    from,
    authority: input.ctx.orchestrationCompatibilityCallerAuthority,
    sessionCaller: input.ctx.orchestrationCaller,
    evidence: input.ctx.orchestrationCompatibilityEvidence,
    candidateDispatchId: undefined
  })
  const paneKey = reporter.paneKey ?? undefined
  if (!input.ctx.orchestrationCaller) {
    assertLifecycleCallerIsNotAnotherParty(input.ctx.runtime, {
      from,
      fromPaneKey: paneKey,
      evidence: input.ctx.orchestrationCompatibilityEvidence
    })
  }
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

/** Neither whoever proposed the package nor anyone who worked its task may judge it. */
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
  if (proposed || worked) {
    throw new OrchestrationError(
      'revisor_nao_independente',
      `${caller.address} ${proposed ? 'proposed this package' : 'worked on its task'}; someone else has to evaluate it.`,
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

function requirePackage(input: RunInput, id: string): ChangePackageRow {
  const pkg = input.ctx.runtime.getOrchestrationDb().changePackages.getPackage(id)
  if (!pkg) {
    throw new OrchestrationError('pacote_nao_encontrado', `Package not found: ${id}`)
  }
  return pkg
}

export function packageShowAccess(
  input: OrchestrationAccessRuleInput<{ package: string; from?: string }>
): { pkg: ChangePackageRow } {
  const pkg = requirePackage(input, input.params.package)
  runParticipant(input, pkg.run_id)
  return { pkg }
}

export function packageEvalAccess(
  input: OrchestrationAccessRuleInput<{ package: string; from?: string }>
): { pkg: ChangePackageRow; caller: PackageCaller } {
  const pkg = requirePackage(input, input.params.package)
  const { caller } = runParticipant(input, pkg.run_id)
  requireIndependentReviewer(input, pkg, caller)
  return { pkg, caller }
}

/** A gate consumed for a package must belong to the package's Run. */
export function requireRunPackage(input: RunInput, run: RunRow, id: string): ChangePackageRow {
  const pkg = requirePackage(input, id)
  if (pkg.run_id !== run.id) {
    throw new OrchestrationError('pacote_nao_encontrado', `Package not found: ${id}`)
  }
  return pkg
}

import type {
  ChangePackageRow,
  DispatchContextRow,
  RunRow,
  TaskRow
} from '../../../../orchestration/db/orchestration-records'
import { isSelfCreatedDispatch } from '../../../../orchestration/db/dispatch-creator-evaluation'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { taskNotFoundError } from '../../../../orchestration/coordinator/dispatch/task-dispatch-refusal'
import { requireGateBinding, requireRunPackage } from '../packages/package-gate-binding'
import { resolveRunScope } from '../runs/run-scope'
import { parseOrchestrationTaskDepsFlag } from '../../../../orchestration/coordinator/dispatch/task-deps-flag'
import { assertWorkerCanReport } from '../../../../orchestration/workers/reports/worker-report-admission'
import { resolveWorkerReporterIdentity } from '../../../../orchestration/workers/reports/reminted-worker-reporter'
import { assertLifecycleCallerIsNotAnotherParty } from '../messaging/lifecycle-caller-fence'
import type { OrchestrationAccessRuleInput } from './orchestration-method-access'
import {
  gateConsumeRefusal,
  parseGateApproval,
  type GateApproval,
  type GateApprovalInput
} from '../../../../orchestration/db/decision-gates/decision-gate-approval'

/** The Run a Run-scoped method acts in, under the one Run-binding rule tasks and gates share. */
export type RunAccess = { run: RunRow }

type RunScopedParams = { run?: string }

function callerRun(
  { ctx, caller }: OrchestrationAccessRuleInput<unknown>,
  runId: string | undefined,
  requireCurrentConsumer: boolean
): RunRow {
  return resolveRunScope(ctx.runtime, {
    runId,
    callerTerminalHandle: caller,
    requireCurrentConsumer,
    legacyCoordinatorRunId: ctx.legacyCoordinatorRunId,
    callerEvidence: ctx.orchestrationCompatibilityEvidence,
    callerSession: ctx.orchestrationCaller
  })
}

/** The caller must coordinate the Run it names, or be bound to one. */
export function coordinatedRunAccess(
  input: OrchestrationAccessRuleInput<RunScopedParams>
): RunAccess {
  return { run: callerRun(input, input.params.run, true) }
}

/** An explicit Run, legacy included, is inspectable; without one the caller reads its own. */
export function inspectedRunAccess(
  input: OrchestrationAccessRuleInput<RunScopedParams>
): RunAccess {
  const { run: runId } = input.params
  const explicit = runId ? input.ctx.runtime.getOrchestrationDb().runs.getRun(runId) : undefined
  if (explicit?.legacy === 1) {
    return { run: explicit }
  }
  return { run: callerRun(input, runId, runId === undefined) }
}

/** The trail outlives its Run: a removed one is still readable by name. */
export function trailAccess(input: OrchestrationAccessRuleInput<RunScopedParams>): {
  runId: string
} {
  const db = input.ctx.runtime.getOrchestrationDb()
  const { run: runId } = input.params
  if (runId && !db.runs.getRun(runId) && db.eventTrail.hasRun(runId)) {
    return { runId }
  }
  return { runId: inspectedRunAccess(input).run.id }
}

/** Malformed --deps is refused before the Run is checked, as before. */
export function taskCreateAccess(
  input: OrchestrationAccessRuleInput<RunScopedParams & { deps?: string }>
): RunAccess & { deps: string[] | undefined } {
  const deps = input.params.deps ? parseOrchestrationTaskDepsFlag(input.params.deps) : undefined
  return { ...coordinatedRunAccess(input), deps }
}

export type TaskUpdateAccessGrant =
  | { kind: 'status'; run: RunRow }
  | { kind: 'note'; dispatch: DispatchContextRow }

export function taskUpdateAccess(
  input: OrchestrationAccessRuleInput<RunScopedParams & { id?: string; note?: string }>
): TaskUpdateAccessGrant {
  const db = input.ctx.runtime.getOrchestrationDb()
  if (input.params.note === undefined) {
    const { run } = coordinatedRunAccess(input)
    const existing = input.params.id ? db.tasks.getTask(input.params.id) : undefined
    if (!existing || existing.run_id !== run.id) {
      throw new OrchestrationError(
        'task_not_found',
        `Task ${input.params.id} was not found in Run ${run.id}.`
      )
    }
    return { kind: 'status', run }
  }

  const from = input.caller ?? input.ctx.orchestrationCaller?.address ?? 'unknown'
  if (input.ctx.orchestrationCaller?.kind === 'peer') {
    throw new OrchestrationError('forbidden', 'Coordinators cannot set worker progress notes.', {
      effectsApplied: false
    })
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
  const remote = paneKey ? db.remoteStops.findActiveRemoteAttachmentForPane(paneKey) : undefined
  if (remote && paneKey) {
    if (input.params.id && input.params.id !== remote.task_id) {
      throw new OrchestrationError(
        'sender_not_assignee',
        `Worker ${from} owns active task ${remote.task_id}, not ${input.params.id}.`,
        { effectsApplied: false }
      )
    }
    throw new OrchestrationError(
      'unsupported_remote_dispatch',
      `Passive task-update notes are not supported for legacy remote-attached Dispatch ${remote.dispatch_id}.`,
      { effectsApplied: false }
    )
  }

  const active = db.dispatchLookup.getActiveDispatchForIdentity(from, paneKey)
  const workingDispatch = active && !isSelfCreatedDispatch(active) ? active : undefined
  if (!workingDispatch) {
    let coordinatesRun = false
    try {
      coordinatedRunAccess(input)
      coordinatesRun = true
    } catch {
      coordinatesRun = false
    }
    if (coordinatesRun) {
      throw new OrchestrationError(
        'forbidden',
        'Coordinators cannot set worker progress notes; task-update --note is only for an active worker.',
        { effectsApplied: false }
      )
    }
    throw new OrchestrationError(
      'dispatch_inactive',
      'task-update --note requires an active worker Dispatch.',
      { effectsApplied: false }
    )
  }
  assertWorkerCanReport({
    dispatchId: workingDispatch.id,
    from,
    workerState: db.workerDispatches.getWorkerDispatch(workingDispatch.id)?.state,
    processCurrent:
      !workingDispatch.process_incarnation ||
      db.workerStops.isDispatchProcessCurrent({
        dispatchId: workingDispatch.id,
        paneKey: paneKey ?? null,
        processIncarnation: reporter.processIncarnation()
      })
  })
  if (input.params.id !== undefined && input.params.id !== workingDispatch.task_id) {
    throw new OrchestrationError(
      'sender_not_assignee',
      `Worker ${from} owns active task ${workingDispatch.task_id}, not ${input.params.id}.`,
      { effectsApplied: false }
    )
  }
  if (input.params.run !== undefined && input.params.run !== workingDispatch.run_id) {
    throw new OrchestrationError(
      'task_not_found',
      `Task ${workingDispatch.task_id} was not found in Run ${input.params.run}.`,
      { effectsApplied: false }
    )
  }
  return { kind: 'note', dispatch: workingDispatch }
}

export function dispatchAccess(
  input: OrchestrationAccessRuleInput<RunScopedParams & { task: string }>
): RunAccess & { task: TaskRow } {
  const task = input.ctx.runtime.getOrchestrationDb().tasks.getTask(input.params.task)
  if (!task) {
    throw taskNotFoundError(`Task not found: ${input.params.task}`, { taskId: input.params.task })
  }
  const { run } = coordinatedRunAccess(input)
  if (task.run_id !== run.id) {
    throw taskNotFoundError(`Task ${task.id} was not found in Run ${run.id}.`, {
      taskId: task.id,
      runId: run.id
    })
  }
  return { run, task }
}

/** Malformed --options is refused before the Task and Run are checked, as before. */
export function gateCreateAccess(
  input: OrchestrationAccessRuleInput<
    RunScopedParams & GateApprovalInput & { task: string; options?: string }
  >
): RunAccess & { options: string[] | undefined; approval: GateApproval | undefined } {
  const options = input.params.options ? parseGateOptions(input.params.options) : undefined
  const approval = parseGateApproval(input.params, options)
  const task = input.ctx.runtime.getOrchestrationDb().tasks.getTask(input.params.task)
  if (!task) {
    throw new Error(`Task not found: ${input.params.task}`)
  }
  const { run } = coordinatedRunAccess(input)
  if (task.run_id !== run.id) {
    throw taskNotFoundError(`Task ${input.params.task} was not found in Run ${run.id}.`, {
      taskId: input.params.task,
      runId: run.id
    })
  }
  if (approval) {
    requireGateBinding(input, task, approval)
  }
  return { run, options, approval }
}

function parseGateOptions(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || !parsed.every((option) => typeof option === 'string')) {
      throw new Error('not an array of strings')
    }
    return parsed
  } catch {
    throw new Error('Invalid --options: must be a JSON array of strings')
  }
}

export function gateResolveAccess(
  input: OrchestrationAccessRuleInput<RunScopedParams & { id: string }>
): RunAccess {
  const existing = input.ctx.runtime.getOrchestrationDb().decisionGates.getGate(input.params.id)
  if (!existing) {
    throw new Error(`Gate not found: ${input.params.id}`)
  }
  const { run } = coordinatedRunAccess(input)
  // Hide foreign gates as missing so probes cannot map other Runs.
  if (existing.run_id !== run.id) {
    throw new Error(`Gate not found: ${input.params.id}`)
  }
  return { run }
}

/** Consuming is held to gate-resolve's rule, refusing with the consume codes. */
export function gateConsumeAccess(
  input: OrchestrationAccessRuleInput<
    RunScopedParams & { id: string; subject?: string; package?: string; commit?: string }
  >
): RunAccess & { pkg: ChangePackageRow | undefined } {
  const { subject, package: packageId, commit } = input.params
  if ((subject === undefined) === (packageId === undefined)) {
    throw new OrchestrationError(
      'invalid_argument',
      subject === undefined ? 'Missing --subject' : 'Pass --subject or --package, not both.'
    )
  }
  if (commit !== undefined && packageId === undefined) {
    throw new OrchestrationError('invalid_argument', '--commit requires --package.')
  }
  const existing = input.ctx.runtime.getOrchestrationDb().decisionGates.getGate(input.params.id)
  if (!existing) {
    throw gateConsumeRefusal(input.params.id, undefined)
  }
  const { run } = coordinatedRunAccess(input)
  if (existing.run_id !== run.id) {
    throw gateConsumeRefusal(input.params.id, undefined)
  }
  const pkg = packageId === undefined ? undefined : requireRunPackage(input, run, packageId)
  if (pkg) {
    // The same hash can be another version or task: only the named package was approved.
    if (
      existing.subject_kind !== 'package' ||
      existing.subject_ref !== pkg.id ||
      existing.task_id !== pkg.task_id
    ) {
      throw new OrchestrationError(
        'gate_de_outro_pacote',
        `Gate ${existing.id} does not approve package ${pkg.id}. Create a gate for it.`
      )
    }
  } else if (
    // A package's hash is spent only through the package, or its verdict and commit go unread.
    existing.subject_sha256 !== null &&
    input.ctx.runtime
      .getOrchestrationDb()
      .changePackages.hasRunPackageWithHash(run.id, existing.subject_sha256)
  ) {
    throw new OrchestrationError(
      'invalid_argument',
      `Gate ${existing.id} approves a package: consume it with --package.`
    )
  }
  return { run, pkg }
}

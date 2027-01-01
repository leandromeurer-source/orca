import { defineOrchestrationMethod } from '../access/orchestration-method-access'
import { startingDispatchCreator } from '../runs/dispatch-creator'
import {
  gateConsumeAccess,
  gateCreateAccess,
  gateResolveAccess,
  inspectedRunAccess
} from '../access/run-access-rules'
import {
  gateSituation,
  normalizeSubjectHash
} from '../../../../orchestration/db/decision-gates/decision-gate-approval'
import { exposeUtcTimestamp } from '../../../../orchestration/db/utc-timestamp'
import type {
  DecisionGateRow,
  GateStatus
} from '../../../../orchestration/db/orchestration-records'
import {
  packagedContentSha256,
  requireMergeablePackage,
  requirePassEvidence
} from '../../../../packages/package-rules'
import { Coordinator } from '../../../../orchestration/coordinator/coordinator'
import {
  GateConsumeParams,
  GateCreateParams,
  GateListParams,
  GateResolveParams,
  RunParams,
  RunStopParams
} from '../../../../../../shared/rpc-contract/orchestration/orchestration-gates-params'

function withSituation(gate: DecisionGateRow) {
  return {
    ...gate,
    // The approval deadlines carry their zone so nobody reads them as local time.
    expires_at: exposeUtcTimestamp(gate.expires_at),
    consumed_at: exposeUtcTimestamp(gate.consumed_at),
    situation: gateSituation(gate)
  }
}

// Keep one coordinator reference for runStop; the DB allows only one active run.
let activeCoordinator: Coordinator | null = null

export const ORCHESTRATION_GATE_METHODS = [
  // Return the run id immediately; callers query persisted progress while coordination runs in the background.
  defineOrchestrationMethod({
    name: 'orchestration.run',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: { class: 'scoped', hostWindow: 'none' } },
    params: RunParams,
    access: { kind: 'localOnly', targets: {} },
    handler: (params, { runtime, orchestrationCaller, callerScope }) => {
      const db = runtime.getOrchestrationDb()

      const existing = db.coordinatorRuns.getActiveCoordinatorRun()
      if (existing) {
        throw new Error(`Coordinator already running: ${existing.id}`)
      }

      const coordinatorHandle = params.from ?? 'coordinator'
      const coordinator = new Coordinator(db, runtime, {
        spec: params.spec,
        coordinatorHandle,
        pollIntervalMs: params.pollIntervalMs,
        maxConcurrent: params.maxConcurrent,
        worktree: params.worktree
      })

      activeCoordinator = coordinator

      const run = db.coordinatorRuns.createCoordinatorRun({
        spec: params.spec,
        coordinatorHandle,
        pollIntervalMs: params.pollIntervalMs,
        starter: startingDispatchCreator(runtime, params.from, orchestrationCaller, callerScope)
          .starter
      })

      // Do not await the loop; results persist for taskList/runStatus.
      coordinator.runFromExistingRun(run.id).finally(() => {
        if (activeCoordinator === coordinator) {
          activeCoordinator = null
        }
      })

      return { runId: run.id, status: 'running' }
    }
  }),

  defineOrchestrationMethod({
    name: 'orchestration.runStop',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: RunStopParams,
    access: { kind: 'localOnly', targets: {} },
    handler: (_params, { runtime }) => {
      const db = runtime.getOrchestrationDb()
      const run = db.coordinatorRuns.getActiveCoordinatorRun()
      if (!run) {
        throw new Error('No active coordinator run')
      }

      if (activeCoordinator) {
        activeCoordinator.stop()
        activeCoordinator = null
      }

      return { runId: run.id, stopped: true }
    }
  }),

  defineOrchestrationMethod({
    name: 'orchestration.gateCreate',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: GateCreateParams,
    access: {
      kind: 'localOnly',
      caller: 'from',
      targets: { task: 'task', run: 'run' },
      rule: gateCreateAccess
    },
    handler: (params, { runtime }, { run, options, approval }) => {
      const db = runtime.getOrchestrationDb()
      const gate = db.decisionGates.createGate({
        taskId: params.task,
        question: params.question,
        options,
        approval,
        createdBy: params.from ?? run.coordinator_handle ?? `run:${run.id}`
      })
      return { gate: withSituation(gate) }
    }
  }),

  defineOrchestrationMethod({
    name: 'orchestration.gateResolve',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: GateResolveParams,
    access: {
      kind: 'writes',
      caller: 'from',
      targets: { id: 'gate', run: 'run' },
      rule: gateResolveAccess
    },
    handler: (params, { runtime }, { run }) => {
      const db = runtime.getOrchestrationDb()
      const gate = db.decisionGates.resolveGate(
        params.id,
        params.resolution,
        params.from ?? run.coordinator_handle ?? `run:${run.id}`
      )
      if (!gate) {
        throw new Error(`Gate not found: ${params.id}`)
      }
      return { gate: withSituation(gate) }
    }
  }),

  defineOrchestrationMethod({
    name: 'orchestration.gateConsume',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: GateConsumeParams,
    access: {
      kind: 'writes',
      caller: 'from',
      targets: { id: 'gate', run: 'run' },
      rule: gateConsumeAccess
    },
    handler: (params, { runtime, recordMutationReceipt }, { run, pkg }) => {
      const db = runtime.getOrchestrationDb()
      const consume = (sha256: string) => {
        let receipt: { gate: ReturnType<typeof withSituation> } | undefined
        const gate = db.decisionGates.consumeGate({
          id: params.id,
          sha256,
          consumedBy: params.from ?? run.coordinator_handle ?? `run:${run.id}`,
          // The receipt commits with the consume, so a retry never finds one without the other.
          record: (consumed) => {
            receipt = { gate: withSituation(consumed) }
            recordMutationReceipt?.(receipt)
          }
        })
        return receipt ?? { gate: withSituation(gate) }
      }
      // `--commit` is the caller's word for what will be merged; it must be the packaged commit, and
      // the hash spent is then the stored one.
      return pkg
        ? packagedContentSha256(runtime, pkg, params.commit).then(async (sha256) => {
            requireMergeablePackage(db, pkg)
            // A red or dirty run recorded after the PASS withdraws what it stood on.
            await requirePassEvidence(runtime, pkg)
            // Read in the same turn as the consume: a newer version cannot slip between them.
            requireMergeablePackage(db, pkg)
            return consume(sha256)
          })
        : consume(normalizeSubjectHash(params.subject ?? ''))
    }
  }),

  // Match taskList: an explicit Run is inspectable; absence means the caller's own.
  defineOrchestrationMethod({
    name: 'orchestration.gateList',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: GateListParams,
    access: {
      kind: 'reads',
      caller: 'from',
      targets: { task: 'task', run: 'run' },
      collection: true,
      rule: inspectedRunAccess
    },
    handler: (params, { runtime }, { run }) => {
      const db = runtime.getOrchestrationDb()
      const gates = db.decisionGates
        .listGates({
          taskId: params.task,
          status: params.status as GateStatus
        })
        .filter((gate) => gate.run_id === run.id)
        .map(withSituation)
      return { runId: run.id, gates, count: gates.length }
    }
  })
]

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Database from '../../../../sqlite/sync-database'
import { RpcDispatcher } from '../../../rpc/dispatcher'
import { ORCHESTRATION_METHODS } from '../../../rpc/methods/orchestration/orchestration'
import { createOrchestrationRpcHarness } from '../../../rpc/methods/orchestration/rpc-test-harness'
import {
  idOf,
  orchestrationRequest,
  resultOf
} from '../../../rpc/orchestration/callers/session.test-fixture'
import { OrchestrationDb } from '../orchestration-db'
import { gateSituation, parseGateApproval } from './decision-gate-approval'
import { reblockTasksWithPendingGates } from '../../coordinator/decision-gates/coordinator-decision-gates'

const runId = 'run_legacy_local'
let db: OrchestrationDb | undefined

afterEach(() => {
  db?.close()
  db = undefined
})

describe('decision gate resolution', () => {
  it('keeps the first answer, replays it, and refuses a different one', () => {
    db = new OrchestrationDb(':memory:')
    const task = db.tasks.createTask({ runId, spec: 'needs one decision' })
    const gate = db.decisionGates.createGate({ taskId: task.id, question: 'Proceed?' })

    expect(db.decisionGates.resolveGate(gate.id, 'yes')).toMatchObject({
      status: 'resolved',
      resolution: 'yes'
    })
    expect(db.decisionGates.resolveGate(gate.id, 'yes')).toMatchObject({
      status: 'resolved',
      resolution: 'yes'
    })
    expect(() => db?.decisionGates.resolveGate(gate.id, 'no')).toThrowError(
      expect.objectContaining({ code: 'answer_conflict' })
    )
    expect(db.decisionGates.getGate(gate.id)).toMatchObject({
      status: 'resolved',
      resolution: 'yes'
    })
    expect(db.tasks.getTask(task.id)?.status).toBe('ready')
  })

  it('leaves a task that moved past ready alone when the answer is replayed', () => {
    db = new OrchestrationDb(':memory:')
    const task = db.tasks.createTask({ runId, spec: 'moved on' })
    const gate = db.decisionGates.createGate({ taskId: task.id, question: 'Proceed?' })
    db.decisionGates.resolveGate(gate.id, 'yes')
    db.taskStatus.updateTaskStatus(task.id, 'failed')

    expect(db.decisionGates.resolveGate(gate.id, 'yes')).toMatchObject({
      status: 'resolved',
      resolution: 'yes'
    })
    expect(db.tasks.getTask(task.id)?.status).toBe('failed')
  })

  it('keeps a task with an unfinished dependency pending until the dependency completes', () => {
    db = new OrchestrationDb(':memory:')
    const dependency = db.tasks.createTask({ runId, spec: 'first' })
    const task = db.tasks.createTask({ runId, spec: 'second', deps: [dependency.id] })
    const gate = db.decisionGates.createGate({ taskId: task.id, question: 'Proceed?' })

    db.decisionGates.resolveGate(gate.id, 'yes')
    expect(db.tasks.getTask(task.id)?.status).toBe('pending')

    db.taskStatus.updateTaskStatus(dependency.id, 'completed')
    expect(db.tasks.getTask(task.id)?.status).toBe('ready')
  })

  it('keeps a task blocked until its last pending gate is answered', () => {
    db = new OrchestrationDb(':memory:')
    const task = db.tasks.createTask({ runId, spec: 'needs two decisions' })
    const first = db.decisionGates.createGate({ taskId: task.id, question: 'Schema?' })
    const second = db.decisionGates.createGate({ taskId: task.id, question: 'Rollout?' })

    db.decisionGates.resolveGate(first.id, 'yes')
    expect(db.tasks.getTask(task.id)?.status).toBe('blocked')

    db.decisionGates.resolveGate(second.id, 'yes')
    expect(db.tasks.getTask(task.id)?.status).toBe('ready')
  })

  it('leaves a completed task with a pending gate completed through answer and reblock', () => {
    db = new OrchestrationDb(':memory:')
    const task = db.tasks.createTask({ runId, spec: 'finished without the gate' })
    const gate = db.decisionGates.createGate({ taskId: task.id, question: 'Proceed?' })
    db.taskStatus.updateTaskStatus(task.id, 'completed', 'done')

    reblockTasksWithPendingGates(db)
    expect(db.tasks.getTask(task.id)).toMatchObject({ status: 'completed', result: 'done' })

    db.decisionGates.resolveGate(gate.id, 'yes')
    expect(db.tasks.getTask(task.id)).toMatchObject({ status: 'completed', result: 'done' })
    expect(db.decisionGates.getGate(gate.id)).toMatchObject({
      status: 'resolved',
      resolution: 'yes'
    })
  })

  it('leaves a task started past its gate dispatched and reblocks it once the dispatch ends', () => {
    db = new OrchestrationDb(':memory:')
    const task = db.tasks.createTask({ runId, spec: 'started past the gate' })
    db.decisionGates.createGate({ taskId: task.id, question: 'Proceed?' })
    db.taskStatus.updateTaskStatus(task.id, 'ready')
    const dispatch = db.dispatches.createDispatchContext({
      taskId: task.id,
      assigneeHandle: 'term_worker',
      creator: { kind: 'terminal', handle: 'term_coordinator' },
      maxDepth: 1
    })

    reblockTasksWithPendingGates(db)
    expect(db.tasks.getTask(task.id)?.status).toBe('dispatched')

    db.dispatchCompletion.failDispatch(dispatch.id, 'worker exited')
    reblockTasksWithPendingGates(db)
    expect(db.tasks.getTask(task.id)?.status).toBe('blocked')
  })

  it('refuses to retry a failed worker dispatch while a decision gate is pending', () => {
    db = new OrchestrationDb(':memory:')
    const task = db.tasks.createTask({ runId, spec: 'needs approval before retry' })
    const initial = db.workerStarts.createStartingWorkerDispatch({
      taskId: task.id,
      startOptions: {},
      creator: { kind: 'terminal', handle: 'term_coordinator' },
      maxDepth: 1
    })
    db.workerDispatches.failWorkerStart(initial.dispatch.id, 'agent_readiness', 'crashed')
    const gate = db.decisionGates.createGate({ taskId: task.id, question: 'Approve retry?' })
    expect(db.tasks.getTask(task.id)?.status).toBe('blocked')

    expect(() =>
      db?.workerStarts.createStartingWorkerDispatch({
        taskId: task.id,
        retryOf: initial.dispatch.id,
        startOptions: {},
        creator: { kind: 'terminal', handle: 'term_coordinator' },
        maxDepth: 1
      })
    ).toThrowError(expect.objectContaining({ code: 'task_not_startable' }))
    expect(db.tasks.getTask(task.id)?.status).toBe('blocked')
    expect(db.dispatches.getDispatchContext(task.id)?.id).toBe(initial.dispatch.id)

    db.decisionGates.resolveGate(gate.id, 'yes')
    const retry = db.workerStarts.createStartingWorkerDispatch({
      taskId: task.id,
      retryOf: initial.dispatch.id,
      startOptions: {},
      creator: { kind: 'terminal', handle: 'term_coordinator' },
      maxDepth: 1
    })
    expect(retry.dispatch.id).not.toBe(initial.dispatch.id)
    expect(db.tasks.getTask(task.id)?.status).toBe('dispatched')
  })
})

const approved = 'a'.repeat(64)
const changed = 'b'.repeat(64)

function approvalGate(resolution?: string, expiresMinutes?: number) {
  db = new OrchestrationDb(':memory:')
  const task = db.tasks.createTask({ runId, spec: 'needs an approval' })
  const approval = parseGateApproval({ subject: approved, approvalOption: 'yes', expiresMinutes }, [
    'yes',
    'no'
  ])
  const gate = db.decisionGates.createGate({ taskId: task.id, question: 'Merge?', approval })
  if (resolution) {
    db.decisionGates.resolveGate(gate.id, resolution)
  }
  return { store: db.decisionGates, task, gate }
}

function expire(gateId: string): void {
  // Stands in for time passing, which the stored row refuses to be edited for.
  db?.db.exec('DROP TRIGGER IF EXISTS trg_decision_gates_guard_update')
  db?.db
    .prepare("UPDATE decision_gates SET expires_at = datetime('now', '-1 minute') WHERE id = ?")
    .run(gateId)
}

function consume(id: string, sha256 = approved) {
  return db?.decisionGates.consumeGate({ id, sha256, consumedBy: 'term_coordinator' })
}

const refusal = (code: string) => expect.objectContaining({ code })

describe('approval bound to content', () => {
  it('refuses a creation that would approve less than it says', () => {
    for (const input of [
      { subject: '', approvalOption: 'yes' },
      { subject: 'abc', approvalOption: 'yes' },
      { subject: approved },
      { subject: approved, approvalOption: 'maybe' },
      { subject: approved, approvalOption: 'yes', expiresMinutes: -1 },
      { subject: approved, approvalOption: 'yes', expiresMinutes: 1e12 },
      { subject: approved, approvalOption: 'yes', subjectKind: 'merge' },
      { approvalOption: 'yes' },
      { expiresMinutes: 0 }
    ]) {
      expect(() => parseGateApproval(input, ['yes', 'no'])).toThrowError(
        refusal('invalid_argument')
      )
    }
    expect(
      parseGateApproval({ subject: 'A'.repeat(64), approvalOption: 'yes' }, undefined)
    ).toMatchObject({ sha256: approved, kind: 'other', expiresMinutes: 1440 })
  })

  it('consumes an approval once, and only for the approved content', () => {
    const { store, gate } = approvalGate()
    expect(() => consume(gate.id)).toThrowError(refusal('pendente'))
    store.resolveGate(gate.id, 'yes')
    expect(() => consume(gate.id, changed)).toThrowError(refusal('conteudo_mudou'))
    expect(consume(gate.id)).toMatchObject({ consumed_by: 'term_coordinator' })
    expect(() => consume(gate.id)).toThrowError(refusal('ja_usado'))
    expect(() => consume('gate_missing')).toThrowError(refusal('nao_encontrado'))
    expect(gateSituation(store.getGate(gate.id)!)).toBe('consumida')
  })

  it('records a negative answer that releases nothing', () => {
    const { gate } = approvalGate('no')
    expect(() => consume(gate.id)).toThrowError(refusal('negado'))
    expect(gateSituation(db!.decisionGates.getGate(gate.id)!)).toBe('negada')
  })

  it('refuses to answer or consume past the expiry, and honors zero as no expiry', () => {
    const { store, gate } = approvalGate('yes')
    expire(gate.id)
    expect(() => consume(gate.id)).toThrowError(refusal('vencido'))

    const unanswered = approvalGate()
    expire(unanswered.gate.id)
    expect(() => consume(unanswered.gate.id)).toThrowError(refusal('vencido'))
    expect(() => unanswered.store.resolveGate(unanswered.gate.id, 'yes')).toThrowError(
      refusal('vencido')
    )
    expect(unanswered.store.getGate(unanswered.gate.id)?.status).toBe('pending')
    expect(store).not.toBe(unanswered.store)

    const forever = approvalGate('yes', 0)
    expect(forever.gate.expires_at).toBeNull()
    expect(consume(forever.gate.id)?.consumed_at).toBeTruthy()
  })

  it('retires an expired unanswered gate when its replacement is created', () => {
    const { store, task, gate } = approvalGate()
    expire(gate.id)
    const next = store.createGate({ taskId: task.id, question: 'Merge again?' })
    expect(store.getGate(gate.id)?.status).toBe('timeout')
    expect(db?.tasks.getTask(task.id)?.status).toBe('blocked')
    store.resolveGate(next.id, 'yes')
    expect(db?.tasks.getTask(task.id)?.status).toBe('ready')
  })

  it('never consumes a common gate', () => {
    db = new OrchestrationDb(':memory:')
    const task = db.tasks.createTask({ runId, spec: 'plain question' })
    const gate = db.decisionGates.createGate({ taskId: task.id, question: 'Proceed?' })
    db.decisionGates.resolveGate(gate.id, 'yes')
    expect(() => consume(gate.id)).toThrowError(refusal('nao_e_aprovacao'))
  })

  it('upgrades a v58 database, keeping its gates as common gates', () => {
    const directory = mkdtempSync(join(tmpdir(), 'orca-v59-'))
    const path = join(directory, 'orchestration.db')
    try {
      const seeded = new OrchestrationDb(path)
      const task = seeded.tasks.createTask({ runId, spec: 'old gate' })
      const gate = seeded.decisionGates.createGate({ taskId: task.id, question: 'Proceed?' })
      seeded.close()
      const raw = new Database(path)
      // A v58 file has none of the later triggers, which name the dropped columns.
      for (const row of raw
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%decision_gates%'"
        )
        .all()) {
        raw.exec(`DROP TRIGGER ${String(row.name)}`)
      }
      // approval_option first: its CHECK names subject_sha256.
      for (const column of [
        'approval_option',
        'subject_sha256',
        'subject_kind',
        'subject_ref',
        'expires_at',
        'consumed_at',
        'consumed_by'
      ]) {
        raw.exec(`ALTER TABLE decision_gates DROP COLUMN ${column}`)
      }
      raw.pragma('user_version = 58')
      raw.close()

      db = new OrchestrationDb(path)
      expect(db.db.pragma('user_version', { simple: true })).toBe(63)
      expect(db.decisionGates.getGate(gate.id)).toMatchObject({
        question: 'Proceed?',
        subject_sha256: null,
        approval_option: null
      })
      expect(db.decisionGates.resolveGate(gate.id, 'yes')).toMatchObject({ status: 'resolved' })
      expect(() =>
        db?.db.prepare('UPDATE decision_gates SET approval_option = ?').run('yes')
      ).toThrow()
    } finally {
      db?.close()
      db = undefined
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it.each([
    ['fails to write the receipt', false],
    ['dies before writing the receipt', true]
  ])('keeps the approval unspent when the host %s', async (_name, receiptStaysPending) => {
    const harness = createOrchestrationRpcHarness()
    const state = harness.setup()
    const dispatcher = new RpcDispatcher({ runtime: state.runtime, methods: ORCHESTRATION_METHODS })
    const task = state.db.tasks.createTask({ spec: 'ship it' })
    const approval = parseGateApproval({ subject: approved, approvalOption: 'yes' }, undefined)
    const { id } = state.db.decisionGates.createGate({
      taskId: task.id,
      question: 'Merge?',
      approval
    })
    state.db.decisionGates.resolveGate(id, 'yes')
    const consumeOnce = () =>
      dispatcher.dispatch(
        orchestrationRequest(
          'orchestration.gateConsume',
          { from: 'term_coord', id, subject: approved },
          { requestId: 'consume-crash' }
        )
      )
    try {
      const receipts = state.db.mutationReceipts
      vi.spyOn(receipts, 'completeMutationReceipt').mockImplementationOnce(() => {
        throw new Error('disk full')
      })
      if (receiptStaysPending) {
        // A process that died never reaches the cleanup that drops its pending receipt.
        vi.spyOn(receipts, 'discardPendingMutationReceipt').mockImplementationOnce(() => {})
      }
      expect(await consumeOnce()).toMatchObject({ ok: false })
      expect(state.db.decisionGates.getGate(id)?.consumed_at).toBeNull()

      const retried = resultOf(await consumeOnce())
      expect(retried.gate).toMatchObject({ situation: 'consumida' })
      expect(resultOf(await consumeOnce()).gate).toEqual(retried.gate)
    } finally {
      vi.restoreAllMocks()
      harness.cleanup()
    }
  })

  it('runs end to end over RPC, replaying one consume request and refusing a new one', async () => {
    const harness = createOrchestrationRpcHarness()
    const state = harness.setup()
    const dispatcher = new RpcDispatcher({ runtime: state.runtime, methods: ORCHESTRATION_METHODS })
    const send = (method: string, params: Record<string, unknown>, requestId?: string) =>
      dispatcher.dispatch(
        orchestrationRequest(
          `orchestration.${method}`,
          { from: 'term_coord', ...params },
          {
            requestId
          }
        )
      )
    try {
      const task = state.db.tasks.createTask({ spec: 'ship it' })
      const created = resultOf(
        await send('gateCreate', {
          task: task.id,
          question: 'Merge?',
          options: '["yes","no"]',
          subject: approved,
          subjectKind: 'commit',
          approvalOption: 'yes'
        })
      )
      expect(created.gate).toMatchObject({ situation: 'pendente', subject_sha256: approved })
      const id = idOf(created.gate)
      resultOf(await send('gateResolve', { id, resolution: 'yes' }))

      expect(await send('gateConsume', { id, subject: changed })).toMatchObject({
        ok: false,
        error: { code: 'conteudo_mudou' }
      })
      const first = resultOf(await send('gateConsume', { id, subject: approved }, 'consume-1'))
      expect(first.gate).toMatchObject({ situation: 'consumida', consumed_by: 'term_coord' })
      expect(
        resultOf(await send('gateConsume', { id, subject: approved }, 'consume-1')).gate
      ).toEqual(first.gate)
      expect(await send('gateConsume', { id, subject: approved })).toMatchObject({
        ok: false,
        error: { code: 'ja_usado' }
      })
      expect(await send('gateConsume', { id: 'gate_missing', subject: approved })).toMatchObject({
        ok: false,
        error: { code: 'nao_encontrado' }
      })

      const otherRun = state.db.runs.createRun({
        objective: 'Another Run',
        coordinatorHandle: 'term_other',
        coordinatorPaneKey: 'tab_other:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
      })
      const foreignTask = state.db.tasks.createTask({ runId: otherRun.id, spec: 'not yours' })
      const foreign = state.db.decisionGates.createGate({
        taskId: foreignTask.id,
        question: 'Merge?',
        approval: parseGateApproval({ subject: approved, approvalOption: 'yes' }, undefined)
      })
      state.db.decisionGates.resolveGate(foreign.id, 'yes')
      expect(await send('gateConsume', { id: foreign.id, subject: approved })).toMatchObject({
        ok: false,
        error: { code: 'nao_encontrado' }
      })
      expect(state.db.decisionGates.getGate(foreign.id)?.consumed_at).toBeNull()
    } finally {
      harness.cleanup()
    }
  })
})

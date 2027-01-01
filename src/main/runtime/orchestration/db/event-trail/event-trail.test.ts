import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TrailEventView } from '#shared/orchestration/event-trail'
import Database from '../../../../sqlite/sync-database'
import { createOrchestrationRpcHarness } from '../../../rpc/methods/orchestration/rpc-test-harness'
import { OrchestrationDb } from '../orchestration-db'

const HASH = 'a'.repeat(64)
const COMMIT = 'c'.repeat(40)
const SECRET = 'FICTITIOUS-SECRET-9f3k'

type TrailReceipt = { runId: string; events: TrailEventView[]; nextAfter: number | null }

describe('orchestration event trail', () => {
  const harness = createOrchestrationRpcHarness()

  afterEach(() => harness.cleanup())

  /** Every recorded operation once, with secrets in each field the trail must not copy. */
  async function deliver() {
    const state = harness.setup()
    const { db } = state
    const call = <T>(name: string, params: Record<string, unknown>) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each caller names the receipt of the method it calls.
      harness.call(`orchestration.${name}`, params, state.ctx) as Promise<T>
    const task = db.tasks.createTask({ spec: `spec ${SECRET}` })
    const check = db.checkRuns.recordCheckRun({
      run_id: state.activeRunId!,
      task_id: task.id,
      worktree: `/repo/${SECRET}`,
      commit_sha: COMMIT,
      worktree_dirty: 0,
      checks_sha256: 'b'.repeat(64),
      status: 'PASS',
      results_json: JSON.stringify([{ output: SECRET }]),
      created_by: 'term_worker'
    })
    const { gate } = await call<{ gate: { id: string } }>('gateCreate', {
      task: task.id,
      question: `Merge ${SECRET}?`,
      options: JSON.stringify(['yes', SECRET]),
      subject: HASH,
      subjectKind: 'commit',
      subjectRef: `https://example.test/?token=${SECRET}`,
      approvalOption: 'yes'
    })
    await call('gateResolve', { id: gate.id, resolution: 'yes' })
    await call('gateConsume', { id: gate.id, subject: HASH })
    const pkg = db.changePackages.createPackage({
      run_id: state.activeRunId!,
      task_id: task.id,
      code: 'FIN-1',
      version: 1,
      kind: 'code',
      title: SECRET,
      base_sha: 'd'.repeat(40),
      commit_sha: COMMIT,
      content_sha256: HASH,
      checks_json: JSON.stringify({ output: SECRET }),
      rollback_plan: SECRET,
      worktree: SECRET,
      repository_id: 'repo',
      proposed_by: 'term_coord',
      proposer_pane_key: null,
      tier: 2,
      tier_reasons_json: JSON.stringify([SECRET])
    })
    db.changePackages.recordEval({
      package_id: pkg.id,
      package_sha256: HASH,
      reviewer: 'term_reviewer',
      result: 'PASS',
      notes: SECRET,
      check_run_id: check.id
    })
    return { state, db, call, task, gate, pkg, check }
  }

  it('records each decision and delivery in order, with who, before and after', async () => {
    const { state, call, gate, pkg, check } = await deliver()
    const { events } = await call<TrailReceipt>('trail', {})

    expect(events.map((e) => [e.entity, e.action, e.actor])).toEqual([
      ['check_run', 'recorded', 'term_worker'],
      ['decision_gate', 'created', 'term_coord'],
      ['decision_gate', 'resolved', 'term_coord'],
      ['decision_gate', 'consumed', 'term_coord'],
      ['change_package', 'created', 'term_coord'],
      ['package_eval', 'evaluated', 'term_reviewer']
    ])
    const [recorded, created, resolved, consumed, packaged, evaluated] = events
    expect(recorded.after).toMatchObject({ id: check.id, status: 'PASS', commit_sha: COMMIT })
    expect(created.before).toBeNull()
    expect(created.after).toMatchObject({ id: gate.id, status: 'pending', subject_sha256: HASH })
    expect(resolved.before).toMatchObject({ status: 'pending', resolution: null })
    expect(resolved.after).toMatchObject({ status: 'resolved', resolution: 'yes' })
    expect(consumed.before).toMatchObject({ consumed_at: null })
    expect(consumed.after).toMatchObject({ consumed_by: 'term_coord' })
    expect(packaged.after).toMatchObject({ id: pkg.id, content_sha256: HASH, version: 1 })
    expect(evaluated).toMatchObject({ taskId: pkg.task_id, runId: pkg.run_id })
    expect(JSON.stringify(events)).not.toContain(SECRET)

    const packagedTask = state.db.tasks.createTask({ spec: 'package gate' })
    state.db.decisionGates.createGate({
      taskId: packagedTask.id,
      question: 'Merge?',
      approval: { sha256: HASH, kind: 'package', ref: pkg.id, option: 'yes', expiresMinutes: 0 }
    })
    const [bound] = (await call<TrailReceipt>('trail', { task: packagedTask.id })).events
    expect(bound.after).toMatchObject({ subject_ref: pkg.id })

    const typed = state.db.tasks.createTask({ spec: 'typed answer' })
    const open = state.db.decisionGates.createGate({ taskId: typed.id, question: 'Which key?' })
    state.db.decisionGates.resolveGate(open.id, `use ${SECRET}`, 'term_coord')
    const [, answered] = (await call<TrailReceipt>('trail', { task: typed.id })).events
    expect(answered.after).toMatchObject({ resolution: null, free_text_answer: 1 })
    expect(JSON.stringify(answered)).not.toContain(SECRET)
  })

  it('filters and pages within the Run, and keeps a removed Run readable', async () => {
    const { state, db, call, task } = await deliver()
    const other = db.tasks.createTask({ spec: 'other' })
    db.decisionGates.createGate({ taskId: other.id, question: 'Proceed?' })

    expect((await call<TrailReceipt>('trail', { task: other.id })).events).toHaveLength(1)
    expect((await call<TrailReceipt>('trail', { entity: 'decision_gate' })).events).toHaveLength(4)
    const first = await call<TrailReceipt>('trail', { task: task.id, limit: 4 })
    const rest = await call<TrailReceipt>('trail', { task: task.id, after: first.nextAfter! })
    expect([first.events.length, rest.events.length, rest.nextAfter]).toEqual([4, 2, null])

    const elsewhere = db.runs.createRun({
      objective: 'Elsewhere',
      coordinatorHandle: 'term_other',
      coordinatorPaneKey: 'tab_other:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    })
    expect((await call<TrailReceipt>('trail', { run: elsewhere.id })).events).toEqual([])
    await expect(call('trail', { run: 'run_never' })).rejects.toMatchObject({
      code: 'run_not_found'
    })

    db.resets.resetAll()
    const removed = await call<TrailReceipt>('trail', { run: state.activeRunId })
    expect(removed.events).toHaveLength(7)
    expect(db.db.prepare('SELECT COUNT(*) AS n FROM gate_delete_permits').get()).toEqual({ n: 0 })
  })

  it('refuses to change or remove events and gates', async () => {
    const { db, gate } = await deliver()
    const refuse = (sql: string, message: string) => expect(() => db.db.exec(sql)).toThrow(message)

    refuse(`UPDATE orchestration_events SET actor = 'x'`, 'immutable')
    refuse('DELETE FROM orchestration_events', 'immutable')
    refuse(
      `INSERT OR REPLACE INTO orchestration_events (id, entity, entity_id, action, after_json)
       VALUES (1, 'check_run', 'x', 'recorded', '{}')`,
      'immutable'
    )
    refuse('DELETE FROM decision_gates', 'never deleted')
    refuse(
      `INSERT OR REPLACE INTO decision_gates (id, task_id, question) VALUES ('${gate.id}', 't', 'q')`,
      'never replaced'
    )
    for (const change of [
      `resolution = 'no'`,
      `status = 'pending'`,
      'consumed_at = NULL',
      `consumed_at = datetime('now')`,
      `expires_at = datetime('now', '+1 year')`,
      `run_id = 'run_elsewhere'`
    ]) {
      refuse(`UPDATE decision_gates SET ${change}`, 'only change when answered or consumed')
    }
  })

  it('adds the trail to a v61 database, recording from then on', () => {
    const directory = mkdtempSync(join(tmpdir(), 'orca-v62-'))
    const path = join(directory, 'orchestration.db')
    try {
      const seeded = new OrchestrationDb(path)
      const run = seeded.runs.createRun({
        objective: 'Old',
        coordinatorHandle: 'term_old',
        coordinatorPaneKey: 'tab_old:cccccccc-cccc-4ccc-8ccc-cccccccccccc'
      })
      const task = seeded.tasks.createTask({ spec: 'old gate', runId: run.id })
      const gate = seeded.decisionGates.createGate({ taskId: task.id, question: 'Proceed?' })
      seeded.close()
      const raw = new Database(path)
      for (const row of raw
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'trigger'
             AND (name LIKE 'trg_trail_%' OR name LIKE 'trg_decision_gates_%'
               OR name LIKE 'trg_orchestration_events_%')`
        )
        .all()) {
        raw.exec(`DROP TRIGGER ${String(row.name)}`)
      }
      raw.exec(`DROP TABLE orchestration_events; DROP TABLE gate_delete_permits;
        ALTER TABLE decision_gates DROP COLUMN created_by;
        ALTER TABLE decision_gates DROP COLUMN resolved_by`)
      raw.pragma('user_version = 61')
      raw.close()

      const db = new OrchestrationDb(path)
      try {
        expect(db.db.pragma('user_version', { simple: true })).toBe(63)
        db.decisionGates.resolveGate(gate.id, 'yes', 'term_old')
        expect(db.eventTrail.listEvents({ runId: run.id, limit: 10 })).toMatchObject([
          { action: 'resolved', actor: 'term_old', entity_id: gate.id }
        ])
        expect(() => db.db.exec('DELETE FROM decision_gates')).toThrow('never deleted')
      } finally {
        db.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

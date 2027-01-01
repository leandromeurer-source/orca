import type Database from '../../../../sqlite/sync-database'
import { ORCHESTRATION_LEGACY_RUN_ID } from '#shared/orchestration/orchestration-rpc-contract'

// An answer is copied only when it is a choice the gate offered: typed text may hold a secret, and
// an event is never deleted.
const offeredAnswer = (row: 'OLD' | 'NEW') =>
  `(${row}.resolution IS ${row}.approval_option OR EXISTS (SELECT 1 FROM json_each(
     CASE WHEN json_valid(${row}.options) THEN ${row}.options ELSE '[]' END)
     WHERE value = ${row}.resolution))`

// Only decision fields are copied: never the question, options, notes, titles, plans or check output.
const gateJson = (row: 'OLD' | 'NEW') => `json_object(
  'id', ${row}.id, 'status', ${row}.status,
  'resolution', CASE WHEN ${offeredAnswer(row)} THEN substr(${row}.resolution, 1, 200) END,
  'free_text_answer', CASE WHEN ${row}.resolution IS NULL OR ${offeredAnswer(row)} THEN 0 ELSE 1 END,
  'subject_kind', ${row}.subject_kind, 'subject_sha256', ${row}.subject_sha256,
  'subject_ref', CASE WHEN ${row}.subject_kind = 'package' THEN ${row}.subject_ref END,
  'approval_option', substr(${row}.approval_option, 1, 200),
  'expires_at', ${row}.expires_at, 'resolved_at', ${row}.resolved_at,
  'consumed_at', ${row}.consumed_at, 'consumed_by', ${row}.consumed_by)`

// `IS NOT` treats NULL as a value, so a column left alone compares equal.
const changed = (...columns: string[]) =>
  columns.map((column) => `NEW.${column} IS NOT OLD.${column}`).join(' OR ')

const GATE_FIXED = [
  'rowid',
  'id',
  'task_id',
  'question',
  'options',
  'created_at',
  'created_by',
  'subject_kind',
  'subject_sha256',
  'subject_ref',
  'approval_option',
  'expires_at'
]
const GATE_ANSWER = ['status', 'resolution', 'resolved_at', 'resolved_by']
const GATE_SPEND = ['consumed_at', 'consumed_by']

const EVENT_COLUMNS = '(run_id, task_id, actor, entity, entity_id, action, before_json, after_json)'

// Rows are only added. REPLACE would skip the delete triggers, so a colliding insert is refused too.
const EVENT_TRAIL_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS orchestration_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT CHECK(id > 0),
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
  run_id      TEXT,
  task_id     TEXT,
  actor       TEXT,
  entity      TEXT NOT NULL
    CHECK(entity IN ('decision_gate', 'change_package', 'package_eval', 'check_run')),
  entity_id   TEXT NOT NULL,
  action      TEXT NOT NULL
    CHECK(action IN ('created', 'resolved', 'consumed', 'evaluated', 'recorded')),
  before_json TEXT,
  after_json  TEXT NOT NULL,
  request_id  TEXT
);

CREATE INDEX IF NOT EXISTS idx_orchestration_events_run
  ON orchestration_events(run_id, occurred_at, id);

CREATE TRIGGER IF NOT EXISTS trg_orchestration_events_no_update
BEFORE UPDATE ON orchestration_events
BEGIN
  SELECT RAISE(ABORT, 'orchestration_events rows are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_orchestration_events_no_delete
BEFORE DELETE ON orchestration_events
BEGIN
  SELECT RAISE(ABORT, 'orchestration_events rows are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_orchestration_events_no_overwrite
BEFORE INSERT ON orchestration_events
WHEN EXISTS (SELECT 1 FROM orchestration_events WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'orchestration_events rows are immutable');
END;

-- Holds a row only inside the reset and retention transactions, the two paths that remove gates.
CREATE TABLE IF NOT EXISTS gate_delete_permits (
  reason TEXT NOT NULL CHECK(reason IN ('reset', 'retention'))
);

CREATE TRIGGER IF NOT EXISTS trg_decision_gates_no_delete
BEFORE DELETE ON decision_gates
WHEN NOT EXISTS (SELECT 1 FROM gate_delete_permits)
BEGIN
  SELECT RAISE(ABORT, 'decision_gates rows are never deleted');
END;

CREATE TRIGGER IF NOT EXISTS trg_decision_gates_no_overwrite
BEFORE INSERT ON decision_gates
WHEN EXISTS (SELECT 1 FROM decision_gates WHERE id = NEW.id OR rowid = NEW.rowid)
BEGIN
  SELECT RAISE(ABORT, 'decision_gates rows are never replaced');
END;

-- The only updates: answering a pending gate, spending an approval once, adopting a legacy Run.
CREATE TRIGGER IF NOT EXISTS trg_decision_gates_guard_update
BEFORE UPDATE ON decision_gates
WHEN ${changed(...GATE_FIXED)}
  OR NOT (
    (OLD.status = 'pending' AND NEW.status IN ('resolved', 'timeout')
      AND NOT (${changed('run_id', ...GATE_SPEND)}))
    OR (OLD.status = 'resolved' AND OLD.resolution IS OLD.approval_option
      AND OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL
      AND NOT (${changed('run_id', ...GATE_ANSWER)}))
    OR (OLD.run_id = '${ORCHESTRATION_LEGACY_RUN_ID}'
      AND NOT (${changed(...GATE_ANSWER, ...GATE_SPEND)}))
  )
BEGIN
  SELECT RAISE(ABORT, 'decision_gates rows only change when answered or consumed');
END;

CREATE TRIGGER IF NOT EXISTS trg_trail_gate_created
AFTER INSERT ON decision_gates
BEGIN
  INSERT INTO orchestration_events ${EVENT_COLUMNS}
  VALUES (NEW.run_id, NEW.task_id, NEW.created_by, 'decision_gate', NEW.id, 'created',
    NULL, ${gateJson('NEW')});
END;

CREATE TRIGGER IF NOT EXISTS trg_trail_gate_updated
AFTER UPDATE ON decision_gates
WHEN ${changed('status', 'consumed_at')}
BEGIN
  INSERT INTO orchestration_events ${EVENT_COLUMNS}
  VALUES (NEW.run_id, NEW.task_id,
    CASE WHEN NEW.consumed_at IS NULL THEN NEW.resolved_by ELSE NEW.consumed_by END,
    'decision_gate', NEW.id,
    CASE WHEN NEW.consumed_at IS NULL THEN 'resolved' ELSE 'consumed' END,
    ${gateJson('OLD')}, ${gateJson('NEW')});
END;

CREATE TRIGGER IF NOT EXISTS trg_trail_package_created
AFTER INSERT ON change_packages
BEGIN
  INSERT INTO orchestration_events ${EVENT_COLUMNS}
  VALUES (NEW.run_id, NEW.task_id, NEW.proposed_by, 'change_package', NEW.id, 'created', NULL,
    json_object('id', NEW.id, 'code', NEW.code, 'version', NEW.version, 'kind', NEW.kind,
      'base_sha', NEW.base_sha, 'commit_sha', NEW.commit_sha,
      'content_sha256', NEW.content_sha256, 'tier', NEW.tier));
END;

CREATE TRIGGER IF NOT EXISTS trg_trail_package_evaluated
AFTER INSERT ON package_evals
BEGIN
  INSERT INTO orchestration_events ${EVENT_COLUMNS}
  VALUES ((SELECT run_id FROM change_packages WHERE id = NEW.package_id),
    (SELECT task_id FROM change_packages WHERE id = NEW.package_id),
    NEW.reviewer, 'package_eval', NEW.id, 'evaluated', NULL,
    json_object('id', NEW.id, 'package_id', NEW.package_id,
      'package_sha256', NEW.package_sha256, 'result', NEW.result,
      'check_run_id', NEW.check_run_id));
END;

CREATE TRIGGER IF NOT EXISTS trg_trail_check_recorded
AFTER INSERT ON check_runs
BEGIN
  INSERT INTO orchestration_events ${EVENT_COLUMNS}
  VALUES (NEW.run_id, NEW.task_id, NEW.created_by, 'check_run', NEW.id, 'recorded', NULL,
    json_object('id', NEW.id, 'commit_sha', NEW.commit_sha, 'worktree_dirty', NEW.worktree_dirty,
      'checks_sha256', NEW.checks_sha256, 'status', NEW.status));
END;
`

export function installEventTrail(db: Database.Database): void {
  db.exec(EVENT_TRAIL_SCHEMA_SQL)
}

/** Wraps gate deletes of a reset or a retention step; run it inside their transaction. */
export const permittingGateDeletes = (reason: 'reset' | 'retention', statements: string) =>
  `INSERT INTO gate_delete_permits (reason) VALUES ('${reason}');
   ${statements}
   DELETE FROM gate_delete_permits;`

export function withGateDeletePermit<T>(db: Database.Database, operation: () => T): T {
  db.prepare("INSERT INTO gate_delete_permits (reason) VALUES ('retention')").run()
  const result = operation()
  // A throw rolls the caller's transaction back, permit included.
  db.prepare('DELETE FROM gate_delete_permits').run()
  return result
}

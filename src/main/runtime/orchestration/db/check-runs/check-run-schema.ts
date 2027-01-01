// Evidence of what ran on a commit: rows are only added. REPLACE would skip the delete trigger,
// so an insert over an existing id is refused too.
export const CHECK_RUN_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS check_runs (
  id              TEXT PRIMARY KEY,
  run_id          TEXT,
  task_id         TEXT,
  worktree        TEXT NOT NULL,
  commit_sha      TEXT,
  worktree_dirty  INTEGER NOT NULL,
  checks_sha256   TEXT NOT NULL,
  status          TEXT NOT NULL CHECK(status IN ('PASS', 'FAIL')),
  results_json    TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  created_by      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_check_runs_worktree ON check_runs(worktree);
CREATE INDEX IF NOT EXISTS idx_check_runs_task ON check_runs(task_id);

CREATE TRIGGER IF NOT EXISTS trg_check_runs_no_update
BEFORE UPDATE ON check_runs
BEGIN
  SELECT RAISE(ABORT, 'check_runs rows are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_check_runs_no_delete
BEFORE DELETE ON check_runs
BEGIN
  SELECT RAISE(ABORT, 'check_runs rows are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_check_runs_no_replace
BEFORE INSERT ON check_runs
WHEN EXISTS (SELECT 1 FROM check_runs WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'check_runs rows are immutable');
END;
`

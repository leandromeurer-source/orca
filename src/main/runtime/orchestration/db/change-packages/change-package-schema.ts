// What was delivered and what its reviewer said: rows are only added. REPLACE would skip the delete
// trigger, so an insert that collides on any unique key is refused too.
export const CHANGE_PACKAGE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS change_packages (
  id                TEXT PRIMARY KEY,
  run_id            TEXT NOT NULL,
  task_id           TEXT NOT NULL,
  code              TEXT NOT NULL,
  version           INTEGER NOT NULL CHECK(version > 0),
  kind              TEXT NOT NULL CHECK(kind IN ('code', 'ddl', 'data', 'config', 'docs')),
  title             TEXT NOT NULL,
  base_sha          TEXT NOT NULL,
  commit_sha        TEXT NOT NULL,
  content_sha256    TEXT NOT NULL,
  checks_json       TEXT NOT NULL,
  rollback_plan     TEXT NOT NULL,
  tier              INTEGER CHECK(tier IN (1, 2)),
  tier_reasons_json TEXT,
  worktree          TEXT NOT NULL,
  repository_id     TEXT NOT NULL,
  proposed_by       TEXT NOT NULL,
  proposer_pane_key TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(code, version)
);

CREATE INDEX IF NOT EXISTS idx_change_packages_run ON change_packages(run_id, task_id);
CREATE INDEX IF NOT EXISTS idx_change_packages_hash ON change_packages(content_sha256);
CREATE INDEX IF NOT EXISTS idx_check_runs_commit ON check_runs(commit_sha);

CREATE TABLE IF NOT EXISTS package_evals (
  id             TEXT PRIMARY KEY,
  package_id     TEXT NOT NULL UNIQUE,
  package_sha256 TEXT NOT NULL,
  reviewer       TEXT NOT NULL,
  result         TEXT NOT NULL CHECK(result IN ('PASS', 'FAIL')),
  notes          TEXT NOT NULL,
  check_run_id   TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TRIGGER IF NOT EXISTS trg_change_packages_no_update
BEFORE UPDATE ON change_packages
BEGIN
  SELECT RAISE(ABORT, 'change_packages rows are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_change_packages_no_delete
BEFORE DELETE ON change_packages
BEGIN
  SELECT RAISE(ABORT, 'change_packages rows are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_change_packages_no_overwrite
BEFORE INSERT ON change_packages
WHEN EXISTS (SELECT 1 FROM change_packages
  WHERE id = NEW.id OR rowid = NEW.rowid OR (code = NEW.code AND version = NEW.version))
BEGIN
  SELECT RAISE(ABORT, 'change_packages rows are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_package_evals_no_update
BEFORE UPDATE ON package_evals
BEGIN
  SELECT RAISE(ABORT, 'package_evals rows are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_package_evals_no_delete
BEFORE DELETE ON package_evals
BEGIN
  SELECT RAISE(ABORT, 'package_evals rows are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_package_evals_no_overwrite
BEFORE INSERT ON package_evals
WHEN EXISTS (SELECT 1 FROM package_evals
  WHERE id = NEW.id OR rowid = NEW.rowid OR package_id = NEW.package_id)
BEGIN
  SELECT RAISE(ABORT, 'package_evals rows are immutable');
END;
`

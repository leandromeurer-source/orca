import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import Database from '../../../../sqlite/sync-database'
import { OrchestrationDb } from '../orchestration-db'
import { migrateV60 } from '../schema/migrate-v60'

const RUN = {
  run_id: null,
  task_id: null,
  worktree: '/repo',
  commit_sha: 'a'.repeat(40),
  worktree_dirty: 0,
  checks_sha256: 'b'.repeat(64),
  status: 'FAIL',
  results_json: '[]',
  created_by: 'cli'
} as const

describe('check_runs is an append-only record', () => {
  const directories: string[] = []
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  function dbPath() {
    const directory = mkdtempSync(join(tmpdir(), 'orca-check-runs-'))
    directories.push(directory)
    return join(directory, 'orchestration.db')
  }

  it('refuses to update, delete or replace a recorded run', () => {
    const db = new OrchestrationDb(dbPath())
    try {
      const row = db.checkRuns.recordCheckRun(RUN)
      for (const sql of [
        "UPDATE check_runs SET status = 'PASS'",
        'DELETE FROM check_runs',
        `INSERT OR REPLACE INTO check_runs SELECT id, run_id, task_id, worktree, commit_sha,
           worktree_dirty, checks_sha256, 'PASS', results_json, created_at, created_by FROM check_runs`,
        `INSERT OR REPLACE INTO check_runs (rowid, id, worktree, worktree_dirty, checks_sha256,
           status, results_json, created_by)
         SELECT rowid, 'check_other', worktree, 0, checks_sha256, 'PASS', '[]', 'x' FROM check_runs`
      ]) {
        expect(() => db.db.exec(sql)).toThrow('check_runs rows are immutable')
      }
      expect(db.checkRuns.latestCheckRun({ worktree: '/repo' })).toEqual(row)
    } finally {
      db.close()
    }
  })

  it('is created and protected by the v60 step alone', () => {
    const db = new Database(dbPath())
    try {
      // `createTables` also makes the table on open, so the step is run by itself here.
      migrateV60(db, 59)
      db.exec(`INSERT INTO check_runs (id, worktree, worktree_dirty, checks_sha256, status,
        results_json, created_by) VALUES ('check_1', '/repo', 0, 'x', 'FAIL', '[]', 'cli')`)
      expect(() => db.exec('DELETE FROM check_runs')).toThrow('check_runs rows are immutable')
    } finally {
      db.close()
    }
  })
})

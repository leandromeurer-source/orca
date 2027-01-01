import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import Database from '../../../../sqlite/sync-database'
import { OrchestrationDb } from '../orchestration-db'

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
           worktree_dirty, checks_sha256, 'PASS', results_json, created_at, created_by FROM check_runs`
      ]) {
        expect(() => db.db.exec(sql)).toThrow('check_runs rows are immutable')
      }
      expect(db.checkRuns.latestCheckRun({ worktree: '/repo' })).toEqual(row)
    } finally {
      db.close()
    }
  })

  it('is added, protected, to a v59 database', () => {
    const path = dbPath()
    new OrchestrationDb(path).close()
    const raw = new Database(path)
    raw.exec('DROP TABLE check_runs')
    raw.pragma('user_version = 59')
    raw.close()

    const db = new OrchestrationDb(path)
    try {
      expect(db.db.pragma('user_version', { simple: true })).toBe(60)
      db.checkRuns.recordCheckRun(RUN)
      expect(() => db.db.exec('DELETE FROM check_runs')).toThrow('check_runs rows are immutable')
    } finally {
      db.close()
    }
  })
})

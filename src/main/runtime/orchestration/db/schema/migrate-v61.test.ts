import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import Database from '../../../../sqlite/sync-database'
import { OrchestrationDb } from '../orchestration-db'

describe('v61 delivery packages', () => {
  it('adds the immutable tables to a v60 database, keeping its check runs', () => {
    const directory = mkdtempSync(join(tmpdir(), 'orca-v61-'))
    const path = join(directory, 'orchestration.db')
    try {
      const seeded = new OrchestrationDb(path)
      const check = seeded.checkRuns.recordCheckRun({
        run_id: null,
        task_id: null,
        worktree: '/repo',
        commit_sha: 'a'.repeat(40),
        worktree_dirty: 0,
        checks_sha256: 'b'.repeat(64),
        status: 'PASS',
        results_json: '[]',
        created_by: 'cli'
      })
      seeded.close()
      const raw = new Database(path)
      raw.exec('DROP TABLE change_packages; DROP TABLE package_evals')
      raw.pragma('user_version = 60')
      raw.close()

      const db = new OrchestrationDb(path)
      try {
        expect(db.db.pragma('user_version', { simple: true })).toBe(61)
        expect(db.checkRuns.latestCheckRunForCommit('a'.repeat(40))?.id).toBe(check.id)
        db.db
          .exec(`INSERT INTO package_evals (id, package_id, package_sha256, reviewer, result, notes)
          VALUES ('e', 'p', 'h', 'r', 'FAIL', 'n')`)
        expect(() => db.db.exec('DELETE FROM package_evals')).toThrow('immutable')
      } finally {
        db.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

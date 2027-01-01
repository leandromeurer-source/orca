import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import Database from '../../../../sqlite/sync-database'
import { OrchestrationDb } from '../orchestration-db'

const ITEM = {
  project_path: '/repo',
  alias: 'MAIL_KEY',
  kind: 'secret' as const,
  purpose: 'Enviar e-mail',
  access_level: 'write' as const,
  owner: 'Ana',
  expires_on: '2027-02-01',
  review_on: null
}

describe('v63 access inventory', () => {
  it('adds the table to a v62 database and enforces one row per project and alias', () => {
    const directory = mkdtempSync(join(tmpdir(), 'orca-v63-'))
    const path = join(directory, 'orchestration.db')
    try {
      new OrchestrationDb(path).close()
      const raw = new Database(path)
      raw.exec('DROP TABLE access_items')
      raw.pragma('user_version = 62')
      raw.close()

      const db = new OrchestrationDb(path)
      try {
        expect(db.db.pragma('user_version', { simple: true })).toBe(63)
        const item = db.accessItems.addItem(ITEM)
        db.db.exec("UPDATE access_items SET updated_at = '2000-01-01 00:00:00'")
        db.db.exec("UPDATE access_items SET owner = 'Bia'")
        expect(db.accessItems.findItem('/repo', 'MAIL_KEY')?.updated_at).not.toBe(
          '2000-01-01 00:00:00'
        )
        const insert = (column: string, value: string) => () =>
          db.db.exec(
            `INSERT INTO access_items (id, project_path, alias, kind, purpose, access_level, owner, ${column})
             VALUES ('x', '/repo', 'OTHER', 'secret', 'p', 'write', 'o', '${value}')`
          )
        expect(insert('expires_on', '2027-02-30')).toThrow('CHECK')
        expect(insert('status', 'paused')).toThrow('CHECK')
        expect(() =>
          db.db.exec(
            `INSERT INTO access_items SELECT 'y', project_path, alias, kind, purpose, access_level,
               owner, status, expires_on, review_on, created_at, updated_at
             FROM access_items WHERE id = '${item.id}'`
          )
        ).toThrow('UNIQUE')
      } finally {
        db.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

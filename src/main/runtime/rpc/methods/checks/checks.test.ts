import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ChecksRunResult } from '#shared/checks/check-run'
import { OrchestrationDb } from '../../../orchestration/db/orchestration-db'
import { runRepositoryChecks } from '../../../checks/repository-checks'
import { CHECKS_METHODS } from './checks'

const [checksRun] = CHECKS_METHODS

describe('orca checks run', () => {
  let repo: string
  let db: OrchestrationDb

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'orca-checks-'))
    db = new OrchestrationDb(':memory:')
    git('init', '-q')
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'test')
    git('config', 'commit.gpgsign', 'false')
  })

  afterEach(() => {
    db.close()
    rmSync(repo, { recursive: true, force: true })
  })

  function git(...args: string[]): string {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  }

  function commit(files: Record<string, string>): string {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(repo, name), content)
    }
    git('add', '-A')
    git('commit', '-qm', 'change')
    return git('rev-parse', 'HEAD')
  }

  async function run(task?: string): Promise<ChecksRunResult> {
    const runtime = {
      showTerminalWorkspaceLaunchScope: async () => ({
        path: repo,
        connectionId: null,
        repo: null
      }),
      getOrchestrationDb: () => db
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only these two members for an existing folder.
    return (await checksRun.handler({ worktree: 'path:repo', task }, { runtime } as never)) as never
  }

  const yaml = `checks:
  - id: lint
    run: node -e "console.log('style nit'); process.exit(3)"
    blocking: false
  - id: gate
    run: node gate.js
  - id: after
    run: node -e "0"
`

  it('fails on a red blocking check and passes once the commit fixes it', async () => {
    const broken = commit({
      'orca.yaml': yaml,
      'gate.js': "console.error('totals do not match'); process.exit(1)"
    })
    const red = (await run()).run
    expect(red).toMatchObject({ status: 'FAIL', commitSha: broken, worktreeDirty: false })
    expect(red?.results).toMatchObject([
      { id: 'lint', status: 'failed', exitCode: 3 },
      { id: 'gate', status: 'failed', exitCode: 1 },
      { id: 'after', status: 'skipped' }
    ])
    expect(red?.results[1].outputTail).toContain('totals do not match')

    const fixed = commit({ 'gate.js': 'process.exit(0)' })
    const green = (await run()).run
    expect(green).toMatchObject({ status: 'PASS', commitSha: fixed, worktreeDirty: false })
    expect(green?.results.map((result) => result.status)).toEqual(['failed', 'passed', 'passed'])
    expect(green?.checksSha256).toBe(red?.checksSha256)
    expect(db.checkRuns.latestCheckRun({ worktree: repo })?.id).toBe(green?.id)
  })

  it('marks a PASS that ran over uncommitted changes', async () => {
    commit({ 'orca.yaml': yaml, 'gate.js': 'process.exit(1)' })
    writeFileSync(join(repo, 'gate.js'), 'process.exit(0)')
    expect((await run()).run).toMatchObject({ status: 'PASS', worktreeDirty: true })
  })

  it('does not call a PASS clean when git was told to ignore an edit', async () => {
    commit({ 'orca.yaml': yaml, 'gate.js': 'process.exit(1)' })
    git('update-index', '--skip-worktree', 'gate.js')
    writeFileSync(join(repo, 'gate.js'), 'process.exit(0)')
    expect((await run()).run).toMatchObject({ status: 'PASS', worktreeDirty: true })
  })

  it('fails loudly when a committed orca.yaml was removed', async () => {
    commit({ 'orca.yaml': yaml, 'gate.js': 'process.exit(0)' })
    rmSync(join(repo, 'orca.yaml'))
    await expect(run()).rejects.toThrow('missing from the workspace')
  })

  it("refuses to file another checkout's result under a task", async () => {
    commit({ 'orca.yaml': yaml, 'gate.js': 'process.exit(0)' })
    const owner = { objective: 'deliver', coordinatorHandle: 'coord', coordinatorPaneKey: null }
    const task = db.tasks.createTask({ spec: 'deliver', runId: db.runs.createRun(owner).id })
    db.checkRuns.taskWorktreeIds = () => ['repo-id::/somewhere/else']
    await expect(run(task.id)).rejects.toThrow('runs in /somewhere/else')
    expect(db.checkRuns.latestCheckRun({})).toBeUndefined()
  })

  it('records nothing when no check is declared', async () => {
    commit({ 'orca.yaml': 'scripts:\n  setup: echo hi\n' })
    expect(await run()).toEqual({ run: null })
    expect(db.checkRuns.latestCheckRun({})).toBeUndefined()
  })

  it('refuses a malformed checks list instead of running part of it', async () => {
    commit({ 'orca.yaml': 'checks:\n  - {id: a, run: node -v, retries: 2}\n' })
    await expect(run()).rejects.toThrow('unknown field "retries"')
    expect(db.checkRuns.latestCheckRun({})).toBeUndefined()
  })

  // Timeout bump: a loaded Windows runner needs time to spawn and then kill a real process tree.
  it('fails a check that passes its deadline', async () => {
    const hang = 'node -e "setTimeout(() => {}, 60000)"'
    const result = await runRepositoryChecks(
      [{ id: 'hang', run: `${hang}\n${hang}`, blocking: true, timeoutSeconds: 1 }],
      { cwd: repo }
    )
    expect(result.status).toBe('FAIL')
    expect(JSON.parse(result.results_json)).toMatchObject([{ status: 'timed_out' }])
  }, 20_000)
})

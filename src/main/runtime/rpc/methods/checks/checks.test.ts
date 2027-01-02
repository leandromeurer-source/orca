import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
  let trusted: boolean
  let workspacePath: string
  let taskFolderRoot: string | undefined
  let baseSetting: string | undefined

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'orca-checks-'))
    db = new OrchestrationDb(':memory:')
    trusted = true
    workspacePath = repo
    taskFolderRoot = undefined
    baseSetting = 'base'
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

  async function run(task?: string, from = 'coord'): Promise<ChecksRunResult> {
    const registered = { id: 'repo-id', path: repo, worktreeBaseRef: baseSetting }
    const runtime = {
      parts: {
        catalog: {
          showTerminalWorkspaceLaunchScope: async () => ({
            id: `repo-id::${workspacePath}`,
            path: workspacePath,
            connectionId: null,
            repo: registered,
            folderWorkspace: null
          }),
          showManagedTerminalWorkspace: async () => ({ taskFolderRoot }),
          getLocalGitExecutionOptionArgs: () => [],
          listRepos: () => [registered]
        },
        commands: {
          getCommittedTrustedOrcaHooks: () => (trusted ? { 'repo-id': { all: {} } } : {})
        },
        registry: { getTerminalLivenessVerdict: () => null }
      },
      getTerminalHandleForPaneKey: () => undefined,
      getLiveTerminalPaneKey: (handle: string) => `tab:${handle}`,
      getTerminalPaneKey: (handle: string) => `tab:${handle}`,
      getOrchestrationDb: () => db
    }
    const params = { worktree: 'path:repo', task, from }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only these members for a registered checkout.
    return (await checksRun.handler(params, { runtime } as never)) as never
  }

  /** A task of a Run that `coord` coordinates, with its worker placed in `worktreeId`. */
  function placedTask(worktreeId: string): string {
    const owner = {
      objective: 'deliver',
      coordinatorHandle: 'coord',
      coordinatorPaneKey: 'tab:coord'
    }
    const task = db.tasks.createTask({ spec: 'deliver', runId: db.runs.createRun(owner).id })
    const { dispatch } = db.workerStarts.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 10,
      taskId: task.id,
      startOptions: {}
    })
    db.db
      .prepare('UPDATE worker_dispatches SET worktree_id = ? WHERE dispatch_id = ?')
      .run(worktreeId, dispatch.id)
    return task.id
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

  it('files a run under a task only from its own checkout and its coordinator', async () => {
    commit({ 'orca.yaml': yaml, 'gate.js': 'process.exit(0)' })
    const elsewhere = placedTask('repo-id::/somewhere/else')
    await expect(run(elsewhere)).rejects.toThrow('runs in repo-id::/somewhere/else')
    // A folder project's workspace id carries an instance suffix after the folder.
    const own = placedTask(`repo-id::${repo}::workspace:8f14e45f-ceea-4a2b-9c3e-1b2d3c4e5f60`)
    await expect(run(own, 'intruder')).rejects.toThrow('not bound to Run')
    expect(db.checkRuns.latestCheckRun({})).toBeUndefined()
    expect((await run(own)).run).toMatchObject({ status: 'PASS', taskId: own })
  })

  it('runs an untrusted branch only while its list is the base list', async () => {
    trusted = false
    commit({ 'orca.yaml': yaml, 'gate.js': 'process.exit(0)' })
    await expect(run()).rejects.toThrow('not approved to run')
    git('branch', 'base')
    expect((await run()).run).toMatchObject({ status: 'PASS' })
    commit({ 'orca.yaml': `${yaml}  - {id: extra, run: node -v}\n` })
    await expect(run()).rejects.toThrow('not approved to run')
  })

  it('does not let a tag named like the base branch stand in for it', async () => {
    trusted = false
    commit({ 'orca.yaml': yaml, 'gate.js': 'process.exit(0)' })
    git('branch', 'base')
    commit({ 'orca.yaml': `${yaml}  - {id: extra, run: node -v}\n` })
    git('tag', 'base')
    await expect(run()).rejects.toThrow('not approved to run')
  })

  it('does not take the branch under review as the base of a repository with no remote', async () => {
    trusted = false
    baseSetting = undefined
    git('symbolic-ref', 'HEAD', 'refs/heads/house')
    commit({ 'orca.yaml': yaml, 'gate.js': 'process.exit(0)' })
    const linked = `${repo}-outsider`
    try {
      git('worktree', 'add', '-q', '-b', 'outsider', linked)
      writeFileSync(join(linked, 'orca.yaml'), `${yaml}  - {id: extra, run: node -v}\n`)
      git('-C', linked, 'commit', '-qam', 'outsider list')
      workspacePath = linked
      await expect(run()).rejects.toThrow('not approved to run')
    } finally {
      rmSync(linked, { recursive: true, force: true })
    }
  })

  it('sees a skipped edit outside the subfolder the workspace is', async () => {
    mkdirSync(join(repo, 'app'))
    commit({ 'app/orca.yaml': 'checks:\n  - {id: a, run: node -v}\n', 'shared.js': '1' })
    git('update-index', '--skip-worktree', 'shared.js')
    writeFileSync(join(repo, 'shared.js'), '2')
    workspacePath = join(repo, 'app')
    expect((await run()).run).toMatchObject({ status: 'PASS', worktreeDirty: true })
  })

  it('does not answer "no checks" for a workspace of several repositories', async () => {
    taskFolderRoot = repo
    await expect(run()).rejects.toThrow('spans several repositories')
    taskFolderRoot = undefined
    workspacePath = join(repo, 'group')
    mkdirSync(join(workspacePath, 'member', '.git'), { recursive: true })
    rmSync(join(repo, '.git'), { recursive: true, force: true })
    await expect(run()).rejects.toThrow('holds several repositories')
  })

  it('does not call clean a PASS that needed a file the run itself created', async () => {
    const creates = `checks:
  - id: make
    run: node -e "require('fs').writeFileSync('new.js', '')"
  - id: use
    run: node new.js
`
    commit({ 'orca.yaml': creates })
    expect((await run()).run).toMatchObject({ status: 'PASS', worktreeDirty: true })
  })

  it('does not call clean a PASS over a submodule its .gitmodules asks to ignore', async () => {
    const library = mkdtempSync(join(tmpdir(), 'orca-checks-lib-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: library })
      writeFileSync(join(library, 'value'), '1')
      for (const args of [
        ['add', '-A'],
        [
          '-c',
          'user.name=t',
          '-c',
          'user.email=t@e',
          '-c',
          'commit.gpgsign=false',
          'commit',
          '-qm',
          'x'
        ]
      ]) {
        execFileSync('git', args, { cwd: library })
      }
      git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library, 'lib')
      git('config', '-f', '.gitmodules', 'submodule.lib.ignore', 'dirty')
      commit({ 'orca.yaml': 'checks:\n  - {id: a, run: node -v}\n' })
      writeFileSync(join(repo, 'lib', 'value'), '2')
      expect((await run()).run).toMatchObject({ status: 'PASS', worktreeDirty: true })
    } finally {
      rmSync(library, { recursive: true, force: true })
    }
  })

  it('does not call clean a PASS whose orca.yaml the commit does not carry', async () => {
    commit({ 'gate.js': 'process.exit(0)' })
    writeFileSync(join(repo, '.git', 'info', 'exclude'), 'orca.yaml\n')
    writeFileSync(join(repo, 'orca.yaml'), yaml)
    expect((await run()).run).toMatchObject({ status: 'PASS', worktreeDirty: true })
  })

  it('keeps credentials a check prints out of the permanent record', async () => {
    const token = `ghp_${'a1B2'.repeat(9)}`
    const leak = `console.log('TOKEN=${token}'); console.log('postgres://app:hunter2secret@db/x')`
    commit({
      'orca.yaml': 'checks:\n  - {id: leak, run: node leak.js}\n',
      'leak.js': leak
    })
    const stored = JSON.stringify((await run()).run?.results)
    expect(stored).toContain('postgres://[redacted]@db/x')
    expect(stored).not.toContain(token)
    expect(stored).not.toContain('hunter2secret')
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
    const check = { id: 'hang', run: `${hang}\n${hang}`, blocking: true, timeoutSeconds: 1 }
    const result = await runRepositoryChecks({ commit: null, checks: [check] }, { cwd: repo })
    expect(result.status).toBe('FAIL')
    expect(JSON.parse(result.results_json)).toMatchObject([{ status: 'timed_out' }])
  }, 20_000)
})

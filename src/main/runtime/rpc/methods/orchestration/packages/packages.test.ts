import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangePackageView, PackageEvalView } from '#shared/orchestration/change-package'
import { readDeclaredChecks, runRepositoryChecks } from '../../../../checks/repository-checks'
import { packageContentSha256 } from '../../../../packages/package-content'
import { createOrchestrationRpcHarness, type OrchestrationRpcState } from '../rpc-test-harness'

const CHECKS = `checks:
  - id: gate
    run: node gate.js
`
const PASSING = { 'orca.yaml': CHECKS, 'gate.js': 'process.exit(0)' }

describe('delivery packages', () => {
  const harness = createOrchestrationRpcHarness()
  let state: OrchestrationRpcState
  let repo: string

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

  /** `base` holds `baseFiles`; the work happens on a branch from it. */
  function branchFrom(baseFiles: Record<string, string>): void {
    commit(baseFiles)
    git('branch', 'base')
    git('checkout', '-qb', 'work')
  }

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'orca-package-'))
    git('init', '-q')
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'test')
    git('config', 'commit.gpgsign', 'false')
    state = harness.setup()
    const workspace = { id: 'repo-id::work', path: repo, connectionId: null, folderWorkspace: null }
    const registered = { id: 'repo-id', path: repo, worktreeBaseRef: 'base' }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the package rules read only these members.
    vi.spyOn(state.runtime, 'showTerminalWorkspaceLaunchScope').mockResolvedValue({
      ...workspace,
      repo: registered
    } as never)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only taskFolderRoot is read.
    vi.spyOn(state.runtime, 'showManagedTerminalWorkspace').mockResolvedValue({} as never)
    vi.spyOn(state.runtime.parts.catalog, 'getLocalGitExecutionOptionArgs').mockReturnValue([])
  })

  afterEach(() => {
    harness.cleanup()
    rmSync(repo, { recursive: true, force: true })
  })

  function dispatchedTask(worker: string): string {
    const task = state.db.tasks.createTask({ spec: `work of ${worker}` })
    state.db.dispatches.createDispatchContext({
      taskId: task.id,
      assigneeHandle: worker,
      creator: { kind: 'system' },
      maxDepth: 10
    })
    return task.id
  }

  function call<T>(name: string, params: Record<string, unknown>): Promise<T> {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each caller names the receipt of the method it calls.
    return harness.call(`orchestration.${name}`, params, state.ctx) as Promise<T>
  }

  async function createPackage(
    taskId: string,
    version = 1,
    extra: Record<string, unknown> = {}
  ): Promise<ChangePackageView> {
    const result = await call<{ package: ChangePackageView }>('packageCreate', {
      task: taskId,
      code: 'FIN-1',
      version,
      title: 'Totals',
      kind: 'code',
      rollbackPlan: 'git revert',
      currentWorktree: 'id:repo-id::work',
      from: 'term_coord',
      ...extra
    })
    return result.package
  }

  function evaluate(
    pkg: ChangePackageView,
    from: string,
    result: 'PASS' | 'FAIL' = 'PASS',
    extra: Record<string, unknown> = {}
  ): Promise<{ eval: PackageEvalView; repeated: boolean }> {
    return call('packageEval', { package: pkg.id, result, notes: 'reviewed', from, ...extra })
  }

  async function recordChecks(): Promise<void> {
    const place = { cwd: repo }
    const result = await runRepositoryChecks(await readDeclaredChecks(place), place)
    state.db.checkRuns.recordCheckRun({
      ...result,
      run_id: null,
      task_id: null,
      worktree: repo,
      created_by: 'term_coord'
    })
  }

  const refusal = (code: string) => expect.objectContaining({ code })

  it('records a package once and never lets it or its evaluation change', async () => {
    branchFrom(PASSING)
    const head = commit({ 'totals.txt': '10\n' })
    await recordChecks()
    const task = dispatchedTask('term_worker')
    const pkg = await createPackage(task)

    expect(pkg).toMatchObject({
      commitSha: head,
      baseSha: git('rev-parse', 'base'),
      proposedBy: 'term_coord',
      tier: null,
      checks: { declarado: true, check_run: { status: 'PASS', worktree_dirty: false } }
    })
    expect(pkg.contentSha256).toMatch(/^[0-9a-f]{64}$/)
    await expect(createPackage(task)).rejects.toEqual(refusal('pacote_ja_existe'))

    dispatchedTask('term_reviewer')
    await evaluate(pkg, 'term_reviewer')
    for (const table of ['change_packages', 'package_evals']) {
      for (const sql of [
        `UPDATE ${table} SET id = 'x'`,
        `DELETE FROM ${table}`,
        `INSERT OR REPLACE INTO ${table} SELECT * FROM ${table}`
      ]) {
        expect(() => state.db.db.exec(sql)).toThrow(`${table} rows are immutable`)
      }
    }
  })

  it('accepts a PASS only on a clean green run of that commit; a FAIL always', async () => {
    branchFrom(PASSING)
    commit({ 'totals.txt': '10\n' })
    await recordChecks()
    const task = dispatchedTask('term_worker')
    // The green run belongs to the commit before this one.
    const head = commit({ 'totals.txt': '11\n' })
    const pkg = await createPackage(task)
    dispatchedTask('term_reviewer')
    await expect(evaluate(pkg, 'term_reviewer')).rejects.toEqual(refusal('checks_pendentes'))

    writeFileSync(join(repo, 'totals.txt'), 'uncommitted\n')
    await recordChecks()
    await expect(evaluate(pkg, 'term_reviewer')).rejects.toEqual(refusal('checks_pendentes'))
    git('checkout', '-q', '--', 'totals.txt')

    await expect(
      evaluate(pkg, 'term_reviewer', 'PASS', { subject: 'a'.repeat(64) })
    ).rejects.toEqual(refusal('conteudo_mudou'))
    await recordChecks()
    const passed = await evaluate(pkg, 'term_reviewer', 'PASS', { subject: pkg.contentSha256 })
    expect(passed).toMatchObject({ repeated: false, eval: { result: 'PASS' } })
    expect(git('rev-parse', 'HEAD')).toBe(head)

    // The first verdict stands.
    await expect(evaluate(pkg, 'term_reviewer', 'FAIL')).resolves.toMatchObject({
      repeated: true,
      eval: { id: passed.eval.id, result: 'PASS' }
    })

    commit({ 'totals.txt': '12\n' })
    const next = await createPackage(task, 2)
    await expect(evaluate(next, 'term_reviewer', 'FAIL')).resolves.toMatchObject({
      eval: { result: 'FAIL', checkRunId: null }
    })
    const first = await call<{ package: ChangePackageView }>('packageShow', {
      package: pkg.id,
      from: 'term_coord'
    })
    expect(first.package.supersededBy).toBe(2)
  })

  it.each([
    ['weakens a blocking check', { 'orca.yaml': `${CHECKS}    blocking: false\n` }],
    ['drops the checks', { 'orca.yaml': 'scripts: {}\n' }],
    ['swaps the command', { 'orca.yaml': CHECKS.replace('node gate.js', 'node -e "0"') }]
  ])('refuses a PASS for a branch that %s', async (_name, files) => {
    branchFrom(PASSING)
    commit(files)
    await recordChecks()
    const pkg = await createPackage(dispatchedTask('term_worker'))
    dispatchedTask('term_reviewer')
    await expect(evaluate(pkg, 'term_reviewer')).rejects.toEqual(refusal('checks_alterados'))
    await expect(evaluate(pkg, 'term_reviewer', 'FAIL')).resolves.toMatchObject({
      eval: { result: 'FAIL' }
    })
  })

  it('says so when neither the base nor the commit declares checks', async () => {
    branchFrom({ 'readme.txt': 'a\n' })
    commit({ 'readme.txt': 'b\n' })
    const pkg = await createPackage(dispatchedTask('term_worker'))
    expect(pkg.checks).toEqual({
      base_ref: 'refs/heads/base',
      declarado: false,
      checks_sha256: null,
      check_run: null
    })
    dispatchedTask('term_reviewer')
    await expect(evaluate(pkg, 'term_reviewer')).resolves.toMatchObject({
      eval: { result: 'PASS', checkRunId: null }
    })
  })

  it('refuses the proposer and whoever worked the task as reviewer', async () => {
    branchFrom({ 'readme.txt': 'a\n' })
    commit({ 'readme.txt': 'b\n' })
    const task = dispatchedTask('term_worker')
    const pkg = await createPackage(task)
    for (const author of ['term_coord', 'term_worker']) {
      await expect(evaluate(pkg, author)).rejects.toEqual(refusal('revisor_nao_independente'))
    }
    const byWorker = await createPackage(task, 2, { from: 'term_worker' })
    await expect(evaluate(byWorker, 'term_worker', 'FAIL')).rejects.toEqual(
      refusal('revisor_nao_independente')
    )
    await expect(evaluate(byWorker, 'term_coord')).resolves.toMatchObject({
      eval: { reviewer: 'term_coord' }
    })
    await expect(evaluate(pkg, 'term_stranger')).rejects.toThrow()
  })

  it('does not let --base or a git replace leave commits of the branch out', async () => {
    branchFrom({ 'readme.txt': 'a\n' })
    const hidden = commit({ 'backdoor.txt': 'x\n' })
    const head = commit({ 'readme.txt': 'b\n' })
    const task = dispatchedTask('term_worker')
    await expect(createPackage(task, 1, { base: hidden })).rejects.toEqual(refusal('base_invalida'))
    // Pretend the base branch already holds the hidden commit.
    git('replace', '--graft', 'base', hidden)
    git('replace', '--graft', hidden)
    await expect(createPackage(task)).resolves.toMatchObject({
      baseSha: git('rev-parse', 'base'),
      commitSha: head
    })
  })

  it('gives one content one hash, whatever the local diff settings', async () => {
    branchFrom({ 'code.js': 'function a() {\n  one\n  two\n  three\n  four\n}\n' })
    const base = git('rev-parse', 'base')
    const head = commit({ 'code.js': 'function a() {\n  one\n  two\n  three\n  FOUR\n}\n' })
    const hash = () => packageContentSha256({ cwd: repo }, base, head)
    const first = await hash()
    git('config', 'diff.noprefix', 'true')
    git('config', 'diff.context', '0')
    git('config', 'diff.algorithm', 'histogram')
    git('config', 'diff.js.xfuncname', '^(.*one.*)$')
    writeFileSync(join(repo, '.git', 'info', 'attributes'), '*.js diff=js binary\n')
    expect(await hash()).toBe(first)

    git('config', 'core.autocrlf', 'false')
    const crlf = commit({ 'code.js': 'function a() {\n  one\n  two\n  three\n  FOUR\r\n}\n' })
    expect(await packageContentSha256({ cwd: repo }, base, crlf)).not.toBe(first)
  })

  it('spends a package gate only on its commit, with a PASS, and on the newest version', async () => {
    branchFrom({ 'readme.txt': 'a\n' })
    const approved = commit({ 'readme.txt': 'b\n' })
    const task = state.db.tasks.createTask({ spec: 'merge it' })
    const pkg = await createPackage(task.id)
    const { gate } = await call<{ gate: { id: string } }>('gateCreate', {
      task: task.id,
      question: 'Merge?',
      subject: pkg.contentSha256,
      subjectKind: 'package',
      subjectRef: pkg.id,
      approvalOption: 'yes'
    })
    await call('gateResolve', { id: gate.id, resolution: 'yes' })
    const consume = (extra: Record<string, unknown>) =>
      call('gateConsume', { id: gate.id, ...extra })

    await expect(consume({ subject: pkg.contentSha256 })).rejects.toEqual(
      refusal('invalid_argument')
    )
    await expect(consume({ package: pkg.id })).rejects.toEqual(refusal('pacote_sem_pass'))
    dispatchedTask('term_reviewer')
    await evaluate(pkg, 'term_reviewer')

    // The base gains a fix, and the branch merges it while keeping its own tree: same diff.
    git('checkout', '-q', 'base')
    commit({ 'fix.txt': 'security fix\n' })
    git('checkout', '-q', 'work')
    git('merge', '-q', '-s', 'ours', '-m', 'merge base', 'base')
    await expect(consume({ package: pkg.id })).rejects.toEqual(refusal('conteudo_mudou'))

    await expect(consume({ package: pkg.id, commit: approved })).resolves.toMatchObject({
      gate: { situation: 'consumida' }
    })
    await expect(consume({ package: pkg.id, commit: approved })).rejects.toEqual(
      refusal('ja_usado')
    )
    await createPackage(task.id, 2)
    await expect(consume({ package: pkg.id, commit: approved })).rejects.toEqual(
      refusal('pacote_substituido')
    )
  })
})

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangePackageView, PackageEvalView } from '#shared/orchestration/change-package'
import { readDeclaredChecks, runRepositoryChecks } from '../../../../checks/repository-checks'
import { packageContentSha256 } from '../../../../packages/package-content'
import { createOrchestrationRpcHarness, type OrchestrationRpcState } from '../rpc-test-harness'
import { createRootDispatch } from '../../../../orchestration/db/root-dispatch-test-fixture'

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
    vi.spyOn(state.runtime.parts.catalog, 'showTerminalWorkspaceLaunchScope').mockResolvedValue({
      ...workspace,
      repo: registered
    } as never)
    vi.spyOn(state.runtime.parts.catalog, 'showManagedTerminalWorkspace').mockResolvedValue(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only taskFolderRoot is read.
      {} as never
    )
    vi.spyOn(state.runtime.parts.catalog, 'getLocalGitExecutionOptionArgs').mockReturnValue([])
    vi.spyOn(state.runtime, 'getTerminalWorktreeIdForHandle').mockReturnValue('repo-id::elsewhere')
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
      tier: 1,
      tierReasons: [],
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

  it('classifies the delivery as Tier 2, and a branch cannot lower its own tier', async () => {
    const declared = 'approval:\n  sensitivePaths:\n    - "pay*"\n'
    branchFrom({ 'orca.yaml': declared, 'payments.ts': '1\n', 'keep.txt': 'a\n' })
    // The branch drops the declaration and touches what it protected.
    commit({ 'orca.yaml': 'scripts: {}\n', 'payments.ts': '2\n' })
    const pkg = await createPackage(dispatchedTask('term_worker'))

    expect(pkg.tier).toBe(2)
    expect(pkg.tierReasons).toEqual(['permissão: orca.yaml', 'sensitivePaths "pay*": payments.ts'])
    // A deleted or renamed file counts under the name it had.
    git('mv', 'keep.txt', 'auth.txt')
    commit({})
    const renamed = await createPackage(dispatchedTask('term_other'), 2)
    expect(renamed.tierReasons).toContain('login/autenticação: auth.txt')
  })

  it('refuses an invalid approval section instead of guessing the tier', async () => {
    branchFrom(PASSING)
    commit({ 'orca.yaml': `${CHECKS}approval:\n  sensitivePath: [a]\n` })
    await expect(createPackage(dispatchedTask('term_worker'))).rejects.toEqual(
      refusal('aprovacao_invalida')
    )
  })

  it('is Tier 2 when the base orca.yaml is broken, and reads patterns from the workspace folder', async () => {
    mkdirSync(join(repo, 'pkg', 'data'), { recursive: true })
    branchFrom({ 'pkg/orca.yaml': 'approval: []\n', 'pkg/data/a.txt': '1\n' })
    commit({
      'pkg/orca.yaml': 'approval:\n  sensitivePaths: ["data/**"]\n',
      'pkg/data/a.txt': '2\n'
    })
    const launch =
      await state.runtime.parts.catalog.showTerminalWorkspaceLaunchScope('id:repo-id::work')
    vi.mocked(state.runtime.parts.catalog.showTerminalWorkspaceLaunchScope).mockResolvedValue({
      ...launch,
      path: join(repo, 'pkg')
    })
    const pkg = await createPackage(dispatchedTask('term_worker'))

    expect(pkg.tier).toBe(2)
    expect(pkg.tierReasons).toEqual([
      'orca.yaml inválido em refs/heads/base',
      'permissão: pkg/orca.yaml',
      'sensitivePaths "data/**": pkg/data/a.txt'
    ])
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
    // Pretend the base branch already holds the hidden commit, by replace refs and by grafts.
    const base = git('rev-parse', 'base')
    git('replace', '--graft', 'base', hidden)
    git('replace', '--graft', hidden)
    await expect(createPackage(task)).resolves.toMatchObject({ baseSha: base, commitSha: head })
    writeFileSync(join(repo, '.git', 'info', 'grafts'), `${base} ${hidden}\n`)
    await expect(createPackage(task, 2)).resolves.toMatchObject({ baseSha: base })
  })

  it('refuses an older --base, which would hide that the branch undoes a fix of the base', async () => {
    commit({ 'fix.txt': 'vulnerable\n' })
    const before = git('rev-parse', 'HEAD')
    commit({ 'fix.txt': 'fixed\n' })
    git('branch', 'base')
    git('checkout', '-qb', 'work')
    commit({ 'fix.txt': 'vulnerable\n', 'readme.txt': 'b\n' })
    const task = dispatchedTask('term_worker')
    await expect(createPackage(task, 1, { base: before })).rejects.toEqual(refusal('base_invalida'))
    await expect(createPackage(task, 1, { base: 'base' })).resolves.toMatchObject({
      baseSha: git('rev-parse', 'base')
    })
  })

  it('refuses a history with two merge bases, where a diff could hide an undone fix', async () => {
    branchFrom({ 'fix.txt': 'vulnerable\n' })
    const first = commit({ 'a.txt': '1\n' })
    git('checkout', '-q', 'base')
    const fixed = commit({ 'fix.txt': 'fixed\n' })
    git('merge', '-q', '--no-ff', '-m', 'take the branch', first)
    git('checkout', '-q', 'work')
    git('merge', '-q', '-s', 'ours', '-m', 'drop the fix', fixed)
    commit({ 'readme.txt': 'b\n' })
    const task = dispatchedTask('term_worker')
    await expect(createPackage(task)).rejects.toEqual(refusal('base_invalida'))
    // The way out the refusal names: one merge base again, and the undone fix is in the diff.
    git('merge', '-q', '-s', 'ours', '-m', 'take the tip', 'base')
    await expect(createPackage(task)).resolves.toMatchObject({ baseSha: git('rev-parse', 'base') })
  })

  it('does not record a green run for a commit that git replace stood another tree in for', async () => {
    branchFrom(PASSING)
    const bad = commit({ 'gate.js': 'process.exit(1)' })
    const good = commit({ 'gate.js': 'process.exit(0) // good' })
    git('reset', '-q', '--hard', bad)
    git('replace', bad, good)
    git('reset', '-q', '--hard')
    await recordChecks()
    const pkg = await createPackage(dispatchedTask('term_worker'))
    expect(pkg.commitSha).toBe(bad)
    dispatchedTask('term_reviewer')
    await expect(evaluate(pkg, 'term_reviewer')).rejects.toEqual(refusal('checks_pendentes'))
  })

  it('refuses a finished author who evaluates under the name of another worker', async () => {
    branchFrom({ 'readme.txt': 'a\n' })
    commit({ 'readme.txt': 'b\n' })
    const pkg = await createPackage(dispatchedTask('term_worker'))
    dispatchedTask('term_reviewer')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the attested handle is read.
    vi.spyOn(state.runtime, 'verifyOrchestrationCompatibilityCaller').mockReturnValue({
      terminalHandle: 'term_worker'
    } as never)
    state.ctx = {
      ...state.ctx,
      orchestrationCompatibilityEvidence: { terminalHandle: 'term_worker' }
    }
    await expect(evaluate(pkg, 'term_reviewer')).rejects.toEqual(refusal('consumer_fenced'))
  })

  it('lets a reviewer whose handle a restart reissued evaluate under the old one', async () => {
    branchFrom({ 'readme.txt': 'a\n' })
    commit({ 'readme.txt': 'b\n' })
    const pkg = await createPackage(dispatchedTask('term_worker'))
    const pane = 'tab_reviewer:11111111-1111-4111-8111-111111111111'
    const incarnation = 'wt::/repo/reviewer@@restored1:inc'
    const hostScope = JSON.stringify({ kind: 'local', hostId: 'local' })
    const review = state.db.tasks.createTask({ spec: 'review' })
    const dispatch = createRootDispatch(
      state.db,
      review.id,
      'term_before',
      pane,
      undefined,
      incarnation
    )
    state.db.db
      .prepare('UPDATE dispatch_contexts SET host_scope = ? WHERE id = ?')
      .run(hostScope, dispatch.id)
    const records = state.runtime.parts.records
    vi.mocked(records.getTerminalPaneKey).mockImplementation((handle) =>
      handle === 'term_coord' ? harness.coordinatorPaneKey : handle === 'term_after' ? pane : null
    )
    vi.mocked(records.getTerminalProcessIncarnation).mockImplementation((handle) =>
      handle === 'term_after' ? incarnation : null
    )
    vi.spyOn(records, 'getTerminalHandleForPaneKey').mockReturnValue('term_after')
    vi.spyOn(records, 'resolveTerminalHandleByProcessIncarnation').mockReturnValue('term_after')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the attested handle is read.
    vi.spyOn(state.runtime, 'verifyOrchestrationCompatibilityCaller').mockReturnValue({
      terminalHandle: 'term_after'
    } as never)
    state.ctx = {
      ...state.ctx,
      orchestrationCompatibilityEvidence: { terminalHandle: 'term_before', paneKey: pane }
    }
    await expect(evaluate(pkg, 'term_before')).resolves.toMatchObject({
      eval: { reviewer: 'term_before' }
    })
  })

  it('refuses whoever worked in the package worktree on another task before it was packaged', async () => {
    branchFrom({ 'readme.txt': 'a\n' })
    commit({ 'readme.txt': 'b\n' })
    dispatchedTask('term_helper')
    state.db.db.exec("UPDATE dispatch_contexts SET created_at = datetime('now', '-1 hour')")
    vi.mocked(state.runtime.getTerminalWorktreeIdForHandle).mockReturnValue('repo-id::work')
    const pkg = await createPackage(dispatchedTask('term_worker'))
    await expect(evaluate(pkg, 'term_helper')).rejects.toEqual(refusal('revisor_nao_independente'))
    vi.mocked(state.runtime.getTerminalWorktreeIdForHandle).mockReturnValue('repo-id::elsewhere')
    await expect(evaluate(pkg, 'term_helper')).resolves.toMatchObject({
      eval: { result: 'PASS' }
    })
  })

  it('answers a missing package and one the caller cannot see alike', async () => {
    branchFrom({ 'readme.txt': 'a\n' })
    commit({ 'readme.txt': 'b\n' })
    const pkg = await createPackage(dispatchedTask('term_worker'))
    for (const id of [pkg.id, 'pkg_missing']) {
      await expect(call('packageShow', { package: id, from: 'term_stranger' })).rejects.toEqual(
        refusal('pacote_nao_encontrado')
      )
    }
  })

  it('keeps a code with its repository and its versions close together', async () => {
    branchFrom({ 'readme.txt': 'a\n' })
    commit({ 'readme.txt': 'b\n' })
    const task = dispatchedTask('term_worker')
    await expect(createPackage(task, 11)).rejects.toEqual(refusal('versao_fora_do_intervalo'))
    await createPackage(task, 10)
    await expect(createPackage(task, 21)).rejects.toEqual(refusal('versao_fora_do_intervalo'))
    const other = { id: 'other-id', path: repo, worktreeBaseRef: 'base' }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the package rules read only these members.
    vi.mocked(state.runtime.parts.catalog.showTerminalWorkspaceLaunchScope).mockResolvedValue({
      id: 'other-id::work',
      path: repo,
      connectionId: null,
      folderWorkspace: null,
      repo: other
    } as never)
    await expect(createPackage(task, 11)).rejects.toEqual(refusal('codigo_de_outro_repositorio'))
  })

  async function approvedGate(taskId: string, pkg: ChangePackageView): Promise<string> {
    const { gate } = await call<{ gate: { id: string } }>('gateCreate', {
      task: taskId,
      question: 'Merge?',
      subject: pkg.contentSha256,
      subjectKind: 'package',
      subjectRef: pkg.id,
      approvalOption: 'yes'
    })
    await call('gateResolve', { id: gate.id, resolution: 'yes' })
    return gate.id
  }

  it('never spends the approval of one package on another with the same hash', async () => {
    branchFrom({ 'readme.txt': 'a\n' })
    commit({ 'readme.txt': 'b\n' })
    const task = state.db.tasks.createTask({ spec: 'merge it' })
    const first = await createPackage(task.id)
    const gate = await approvedGate(task.id, first)
    // Same commit and hash, another rollback plan.
    const second = await createPackage(task.id, 2, { rollbackPlan: 'none' })
    dispatchedTask('term_reviewer')
    await evaluate(second, 'term_reviewer')
    await expect(call('gateConsume', { id: gate, package: second.id })).rejects.toEqual(
      refusal('gate_de_outro_pacote')
    )
  })

  it('does not let a gate that names no package stand in for one', async () => {
    branchFrom({ 'readme.txt': 'a\n' })
    commit({ 'readme.txt': 'b\n' })
    const task = state.db.tasks.createTask({ spec: 'merge it' })
    const probe = await createPackage(task.id)
    const gate = (code: string, extra: Record<string, unknown>) =>
      call<{ gate: { id: string } }>('gateCreate', {
        task: task.id,
        question: code,
        subject: probe.contentSha256,
        approvalOption: 'yes',
        ...extra
      })
    await expect(gate('no kind', {})).rejects.toEqual(refusal('invalid_argument'))
    await expect(
      gate('wrong ref', { subjectKind: 'package', subjectRef: 'pkg_other' })
    ).rejects.toEqual(refusal('invalid_argument'))

    // A gate opened before the package existed carries no kind.
    const early = state.db.decisionGates.createGate({
      taskId: task.id,
      question: 'Early?',
      approval: {
        sha256: probe.contentSha256,
        kind: 'other',
        ref: null,
        option: 'yes',
        expiresMinutes: 0
      }
    })
    await call('gateResolve', { id: early.id, resolution: 'yes' })
    await expect(
      call('gateConsume', { id: early.id, subject: probe.contentSha256 })
    ).rejects.toEqual(refusal('invalid_argument'))
  })

  it('withdraws the PASS when a later run of the commit is not clean', async () => {
    branchFrom(PASSING)
    commit({ 'totals.txt': '10\n' })
    await recordChecks()
    const task = state.db.tasks.createTask({ spec: 'merge it' })
    const pkg = await createPackage(task.id)
    dispatchedTask('term_reviewer')
    await evaluate(pkg, 'term_reviewer')
    const gate = await approvedGate(task.id, pkg)
    writeFileSync(join(repo, 'totals.txt'), 'uncommitted\n')
    await recordChecks()
    await expect(call('gateConsume', { id: gate, package: pkg.id })).rejects.toEqual(
      refusal('checks_pendentes')
    )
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

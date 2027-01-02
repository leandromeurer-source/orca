import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccessItemView, AccessListResult } from '#shared/access/access-item'
import { OrchestrationDb } from '../../../orchestration/db/orchestration-db'
import { ACCESS_METHODS } from './access'

const SECRET_VALUE = 'zz-valor-ficticio-123456'

describe('orca access', () => {
  let project: string
  let db: OrchestrationDb
  let repos: { path: string; connectionId?: string }[]

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2027, 0, 15, 12))
    project = realpathSync(mkdtempSync(join(tmpdir(), 'orca-access-')))
    db = new OrchestrationDb(':memory:')
    repos = [{ path: project }]
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    db.close()
    rmSync(project, { recursive: true, force: true })
  })

  async function call<T>(name: string, params: Record<string, unknown>): Promise<T> {
    const method = ACCESS_METHODS.find((candidate) => candidate.name === `access.${name}`)!
    const runtime = {
      getOrchestrationDb: () => db,
      parts: { catalog: { listVisibleRepos: () => repos } }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these members.
    return (await method.handler(params as never, { runtime } as never)) as T
  }

  function add(alias: string, extra: Record<string, unknown> = {}) {
    return call<{ item: AccessItemView }>('add', {
      project,
      alias,
      kind: 'secret',
      purpose: 'Enviar e-mail',
      level: 'write',
      owner: 'Ana',
      reviewOn: '2027-06-01',
      ...extra
    }).then((reply) => reply.item)
  }

  const list = () => call<AccessListResult>('list', { project })
  const refusal = (code: string) => expect.objectContaining({ code })

  it('keeps one entry per project and alias, and renews it only after a revoke', async () => {
    const item = await add('MAIL_KEY')
    // Repeating the same add is safe.
    await expect(add('MAIL_KEY')).resolves.toMatchObject({ id: item.id })
    await expect(add('MAIL_KEY', { owner: 'Bia' })).rejects.toEqual(refusal('acesso_ja_existe'))

    await expect(call('revoke', { id: item.id })).resolves.toMatchObject({
      item: { status: 'revoked', attention: [] }
    })
    await expect(call('revoke', { id: item.id })).resolves.toMatchObject({
      item: { status: 'revoked' }
    })
    expect((await list()).items.map((entry) => entry.status)).toEqual(['revoked'])

    await expect(add('MAIL_KEY', { owner: 'Bia' })).resolves.toMatchObject({
      id: item.id,
      owner: 'Bia',
      status: 'active'
    })
    await expect(call('revoke', { id: 'access_nada' })).rejects.toEqual(
      refusal('acesso_nao_encontrado')
    )
  })

  it('reads expired the day after the expiry date, and says what is due', async () => {
    await add('PAST', { expires: '2027-01-14' })
    await add('TODAY', { expires: '2027-01-15' })
    await add('LATER', { expires: '2027-03-01' })
    await add('UNREVIEWED', { reviewOn: undefined })
    await add('LATE_REVIEW', { reviewOn: '2027-01-01' })
    const gone = await add('GONE', { expires: '2026-01-01' })
    await call('revoke', { id: gone.id })

    const { items } = await call<{ items: AccessItemView[] }>('due', {})
    expect(items.map(({ alias, status, attention }) => [alias, status, attention])).toEqual([
      ['LATE_REVIEW', 'active', ['review_overdue']],
      ['PAST', 'expired', ['expired']],
      ['TODAY', 'active', ['expiring']],
      ['UNREVIEWED', 'active', ['no_review']]
    ])
  })

  it.each([
    [{ expires: '2027-02-30' }, 'acesso_invalido'],
    [{ reviewOn: '15/01/2027' }, 'acesso_invalido'],
    [{ kind: 'password' }, 'acesso_invalido'],
    [{ level: 'admin' }, 'acesso_invalido'],
    [{ project: 'relative/folder' }, 'acesso_invalido'],
    [{ purpose: 'uma linha\noutra' }, 'acesso_invalido'],
    [{ purpose: `MAIL_KEY=${SECRET_VALUE}` }, 'segredo_no_texto'],
    [{ owner: 'Bearer abcdefghijklmnop' }, 'segredo_no_texto'],
    [{ purpose: 'a'.repeat(8) + '0123456789abcdef'.repeat(4) }, 'segredo_no_texto'],
    [{ purpose: '3f2b8c1a-9d4e-4f6a-8b2c-1e5d7a9c0b3f' }, 'segredo_no_texto'],
    [{ purpose: 'whsec_0123456789ab' }, 'segredo_no_texto'],
    [{ purpose: 're_AbCd1234_efGh5678ij' }, 'segredo_no_texto'],
    [{ project: `/tmp/a\u001b[2J` }, 'acesso_invalido'],
    [{ project: `/${'a'.repeat(5000)}` }, 'acesso_invalido'],
    [{ purpose: `senha: ${SECRET_VALUE}` }, 'segredo_no_texto'],
    [{ alias: 'sbp_0123456789abcdef' }, 'segredo_no_texto'],
    [{ purpose: 'Q7fK2mZp9Xb4Lr8TnV3cWq6Yd1' }, 'segredo_no_texto']
  ])('refuses %o without storing it', async (extra, code) => {
    const error = await add('MAIL_KEY', extra).catch((thrown: Error) => thrown)
    expect(error).toMatchObject({ code })
    expect(String(error)).not.toContain(SECRET_VALUE)
    expect(db.accessItems.listItems()).toEqual([])
  })

  it('lists declared names that are missing, and never a value', async () => {
    vi.stubEnv('MAIL_KEY', SECRET_VALUE)
    vi.stubEnv('DB_PASSWORD', SECRET_VALUE)
    writeFileSync(
      join(project, 'orca.yaml'),
      `secrets:\n  - MAIL_KEY\n  - name: DB_PASSWORD\n    value: ${SECRET_VALUE}\n    description: ${SECRET_VALUE}\n`
    )
    writeFileSync(join(project, '.env'), `DB_PASSWORD=${SECRET_VALUE}\n`)
    await add('MAIL_KEY')

    const result = await call<AccessListResult>('list', {})
    expect(result.items.map((item) => item.alias)).toEqual(['MAIL_KEY'])
    expect(result.undeclared).toEqual([{ projectPath: project, name: 'DB_PASSWORD' }])
    expect(JSON.stringify(result)).not.toContain(SECRET_VALUE)

    await call('revoke', { id: result.items[0].id })
    expect(
      (await call<AccessListResult>('list', {})).undeclared.map((entry) => entry.name)
    ).toEqual(['MAIL_KEY', 'DB_PASSWORD'])

    writeFileSync(join(project, 'orca.yaml'), 'secrets: [\n')
    await expect(list()).resolves.toMatchObject({
      unchecked: [{ projectPath: project, reason: 'orca.yaml could not be parsed' }]
    })
  })

  it('files a worktree under its repository', async () => {
    const worktree = join(project, 'wt')
    mkdirSync(worktree)
    writeFileSync(join(worktree, '.git'), `gitdir: ${join(project, '.git', 'worktrees', 'wt')}\n`)
    await expect(add('MAIL_KEY', { project: worktree })).resolves.toMatchObject({
      projectPath: project
    })
  })

  it('never reads a local folder for a project on another host, however it is spelled', async () => {
    writeFileSync(join(project, 'orca.yaml'), 'secrets: [DB_PASSWORD]\n')
    const link = `${project}-link`
    symlinkSync(project, link, 'junction')
    repos = [{ path: project }, { path: link, connectionId: 'box' }]
    await expect(list()).resolves.toMatchObject({
      undeclared: [],
      unchecked: [
        {
          projectPath: project,
          reason:
            'this path is also a project on another host, so its local orca.yaml is not checked'
        }
      ]
    })
    rmSync(link)
  })

  it('keeps working with an SSH project whose path has another shape', async () => {
    const windows = 'C:\\Users\\ana\\app'
    repos = [{ path: project }, { path: windows, connectionId: 'box' }]
    await expect(add('MAIL_KEY')).resolves.toMatchObject({ projectPath: project })
    await expect(add('MAIL_KEY', { project: windows })).resolves.toMatchObject({
      projectPath: windows
    })
    await expect(call('list', {})).resolves.toMatchObject({
      unchecked: [{ projectPath: windows, reason: 'project on another host' }]
    })
    await expect(call('list', { project: windows })).resolves.toMatchObject({
      items: [{ alias: 'MAIL_KEY' }]
    })
  })

  it('accepts variable names that only resemble a key prefix', async () => {
    const names = [
      'NPM_AUTH_TOKEN',
      'NPM_CONFIG_TOKEN',
      'SB_SECRET_KEY_PROD',
      'RE_ENGAGEMENT_API_KEY'
    ]
    writeFileSync(join(project, 'orca.yaml'), `secrets: [${names.join(', ')}]\n`)
    expect((await list()).undeclared.map((entry) => entry.name)).toEqual(names)
    for (const name of names) {
      await expect(add(name)).resolves.toMatchObject({ alias: name })
    }
  })

  it.each(['secrets:\n  DB_PASSWORD: x\n', 'secrets: [MAIL_KEY, "not a name"]\n'])(
    'says when declarations cannot be read: %s',
    async (yaml) => {
      writeFileSync(join(project, 'orca.yaml'), yaml)
      const result = await list()
      expect(result.unchecked.map((entry) => entry.projectPath)).toEqual([project])
      expect(JSON.stringify(result)).not.toContain('not a name')
    }
  )
})

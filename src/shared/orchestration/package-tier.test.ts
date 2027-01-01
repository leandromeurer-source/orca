import { describe, expect, it } from 'vitest'
import { parseOrcaYaml } from '../workspace-setup/orca-yaml'
import { classifyPackageTier } from './package-tier'
import { matchesSensitivePath } from './sensitive-path-pattern'

const UNDECLARED = { base: null, commit: null }

function tierOf(path: string, declared: Parameters<typeof classifyPackageTier>[0]['declared']) {
  return classifyPackageTier({ kind: 'code', changedPaths: [path], declared })
}

describe('package risk tier', () => {
  it.each([
    ['supabase/migrations/0001_init.ts', 'migrations'],
    ['db/schema.SQL', 'SQL'],
    ['.env.production', 'segredo/ambiente'],
    ['config/prod.env', 'segredo/ambiente'],
    ['certs/server.pem', 'segredo/ambiente'],
    ['src/clientSecret.ts', 'segredo/ambiente'],
    ['src/login-form.tsx', 'login/autenticação'],
    ['src/useSignIn.ts', 'login/autenticação'],
    ['src/OAuth/callback.ts', 'login/autenticação'],
    ['src/autenticação.ts', 'login/autenticação'],
    ['src/user-permissions.ts', 'permissão'],
    ['supabase/rls.ts', 'permissão'],
    ['.github/CODEOWNERS', 'permissão'],
    ['.env-production', 'segredo/ambiente'],
    ['.env2', 'segredo/ambiente'],
    ['.envlocal', 'segredo/ambiente'],
    ['.dev.vars', 'segredo/ambiente'],
    ['.htpasswd', 'segredo/ambiente'],
    ['src/apiKeys.ts', 'segredo/ambiente'],
    ['private_key.ts', 'segredo/ambiente'],
    ['src/passwd.ts', 'segredo/ambiente'],
    ['src/passkey.ts', 'segredo/ambiente'],
    ['src/policy.ts', 'permissão'],
    ['src/access-policy.ts', 'permissão'],
    ['src/2fa.ts', 'login/autenticação'],
    ['src/session.ts', 'login/autenticação'],
    ['authservice.go', 'login/autenticação'],
    ['src/jwt.ts', 'segredo/ambiente'],
    ['src/oauth2/callback.ts', 'login/autenticação'],
    ['src/auth0.ts', 'login/autenticação'],
    ['.github/workflows/ci.yml', 'workflow']
  ])('without orca.yaml, %s is Tier 2 (%s)', (path, label) => {
    expect(tierOf(path, UNDECLARED)).toEqual({ tier: 2, reasons: [`${label}: ${path}`] })
  })

  it.each([
    'README.md',
    'src/author.ts',
    'src/authority.ts',
    'src/designing.ts',
    'src/log-index.ts',
    'src/sign-info.ts',
    'src/totals.ts',
    'docs/environment.md'
  ])('without orca.yaml, %s is Tier 1 with no reason', (path) => {
    expect(tierOf(path, UNDECLARED)).toEqual({ tier: 1, reasons: [] })
  })

  it.each(['ddl', 'data', 'config'] as const)('kind %s alone is Tier 2', (kind) => {
    expect(classifyPackageTier({ kind, changedPaths: ['a.txt'], declared: UNDECLARED })).toEqual({
      tier: 2,
      reasons: [`tipo: ${kind}`]
    })
  })

  it('lists every reason of a combination, and caps a rule at five files', () => {
    const changedPaths = ['.env', 'src/auth/a.ts', ...[1, 2, 3, 4, 5, 6].map((n) => `q${n}.sql`)]
    expect(
      classifyPackageTier({ kind: 'ddl', changedPaths, declared: UNDECLARED }).reasons
    ).toEqual([
      'tipo: ddl',
      'segredo/ambiente: .env',
      'login/autenticação: src/auth/a.ts',
      ...[1, 2, 3, 4, 5].map((n) => `SQL: q${n}.sql`),
      'SQL: +1 arquivos'
    ])
  })

  it("replaces the built-in paths with the base branch's list, but never the secret rules", () => {
    const declared = { base: ['src/billing/**'], commit: ['src/billing/**'] }
    expect(tierOf('db/schema.sql', declared)).toEqual({ tier: 1, reasons: [] })
    expect(tierOf('src/billing/a/total.ts', declared).tier).toBe(2)
    expect(tierOf('.env', declared).tier).toBe(2)
  })

  it('keeps the built-in paths when only the branch declares a list', () => {
    const declared = { base: null, commit: ['docs/**'] }
    expect(tierOf('db/schema.sql', declared).tier).toBe(2)
    expect(tierOf('docs/a.md', declared).tier).toBe(2)
  })

  it.each([
    ['src/pay/**', 'src/pay/a/b.ts', true],
    ['src/pay/**', 'src/payments/a.ts', false],
    ['src/pay/', 'src/pay/a.ts', true],
    ['src/pay/*.ts', 'src/pay/deep/a.ts', false],
    ['**/*.tf', 'main.tf', true],
    ['*.tf', 'infra/main.TF', true],
    ['infra', 'a/infra/main.txt', true],
    ['/infra/**', 'a/infra/main.txt', false],
    ['{billing,pay}/**', 'pay/a.ts', true],
    ['.github/**', '.github/dependabot.yml', true],
    ['a?c.txt', 'abc.txt', true],
    ['a.c', 'abc', false],
    ['db/**', 'db', false],
    ['a/**/b', 'a/b', true],
    ['relatório/**', 'relatório/a.txt'.normalize('NFD'), true],
    ['relatório'.normalize('NFD'), 'relatório', true],
    // A pattern built to backtrack finishes at once.
    [`${'*a'.repeat(100)}b`, 'a'.repeat(400), false]
  ])('glob %s on %s is %s', (pattern, path, expected) => {
    expect(matchesSensitivePath(path, pattern)).toBe(expected)
  })

  it.each([
    'approval: []',
    'approval:\n  sensitivePaths: src/**',
    'approval:\n  sensitivePaths: []',
    'approval:\n  sensitivePaths: ["!src/**"]',
    'approval:\n  sensitivePaths: [1]',
    'approval:\n  sensitivePaths: ["db/[0-9]*.sql"]',
    'approval:\n  sensitivePaths: ["x{y"]',
    'approval:\n  sensitivePaths: ["../x"]',
    'approval:\n  sensitivePaths: ["/"]',
    `approval:\n  sensitivePaths: ["${'{a,b}'.repeat(12)}"]`,
    // Repeats write the same pattern but double the work of writing it.
    `approval:\n  sensitivePaths: ["${'{a,a}'.repeat(51)}"]`,
    'approval:\n  sensitivePaths: [a]\n  other: true'
  ])('refuses the whole section: %s', (yaml) => {
    expect(parseOrcaYaml(yaml)?.approvalError).toBeDefined()
    expect(parseOrcaYaml(yaml)?.approval).toBeUndefined()
  })
})

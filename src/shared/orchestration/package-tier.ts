import type { PackageKind } from './change-package'
import { compileSensitivePath } from './sensitive-path-pattern'

export type PackageTier = { tier: 1 | 2; reasons: string[] }

const MAX_PATHS_PER_RULE = 5
const SENSITIVE_KINDS: readonly PackageKind[] = ['ddl', 'data', 'config']

const SECRET_WORDS = [
  'secret',
  'secrets',
  'segredo',
  'segredos',
  'credential',
  'credentials',
  'credencial',
  'credenciais',
  'password',
  'passwords',
  'senha',
  'senhas',
  'vault',
  'token',
  'tokens',
  'apikey',
  'jwt',
  'passwd',
  'passkey',
  'passkeys',
  'privatekey',
  'apikeys',
  'htpasswd',
  'keystore'
]
const PERMISSION_WORDS = [
  'permission',
  'permissions',
  'permissao',
  'permissoes',
  'rbac',
  'acl',
  'rls',
  'role',
  'roles',
  'policy',
  'policies'
]
const LOGIN_WORDS = [
  'login',
  'signin',
  'signup',
  'auth',
  'authn',
  'authz',
  'oauth',
  'sso',
  'mfa',
  'authentication',
  'authenticate',
  'authenticator',
  'authorization',
  'authorize',
  'autenticacao',
  'autorizacao',
  'logout',
  'session',
  'sessions',
  '2fa',
  'otp',
  'totp'
]
const MIGRATION_WORDS = ['migration', 'migrations', 'migrate', 'migracao', 'migracoes']

type Path = { name: string; full: string; local: string; words: Set<string>; parts: Set<string> }

// Whole words, so `author.ts` is not a login file; `signIn` and `log-in` still are.
function wordsOf(path: string): Pick<Path, 'words' | 'parts'> {
  const words = new Set<string>()
  const single = new Set<string>()
  for (const segment of path.split('/')) {
    const parts = segment
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/)
      .filter(Boolean)
      .map((part) => part.toLowerCase())
    for (const [index, part] of parts.entries()) {
      // With and without a version number, so `oauth2` and `auth0` still read as login.
      single.add(part)
      for (const word of [part, part + (parts[index + 1] ?? '')]) {
        words.add(word).add(word.replace(/\d+$/, ''))
      }
    }
  }
  return { words, parts: single }
}

const hasAny = (path: Path, words: readonly string[]): boolean =>
  words.some((word) => path.words.has(word))

/** Long terms also count at the start of a word written together, as in `authservice.go`. */
const startsAny = (path: Path, stem: RegExp): boolean =>
  // Not on joined pairs: `log-index` is no "login".
  [...path.parts].some((part) => stem.test(part))

const SECRET_STEMS = /^(secret|credential|password|passwd|passkey|apikey|privatekey)/
const PERMISSION_STEMS = /^permission/
// `author` and `authority` are not authentication; `authorization` and `authorize` are.
const LOGIN_STEMS = /^(auth(?!or)|authoriz|oauth|signin|login|autentica|autoriza)/

type Rule = { label: string; matches: (path: Path) => boolean }

/** Sensitive whatever the repository declares. */
const ALWAYS_RULES: readonly Rule[] = [
  {
    label: 'segredo/ambiente',
    matches: (path) =>
      /^\.env|\.env$|^\.dev\.vars|\.(pem|key|p12|pfx|jks|keystore)$|^id_(rsa|ed25519|ecdsa)|^\.(netrc|npmrc|pypirc|htpasswd)$/.test(
        path.name
      ) ||
      hasAny(path, SECRET_WORDS) ||
      startsAny(path, SECRET_STEMS)
  },
  {
    label: 'permissão',
    matches: (path) =>
      path.name === 'codeowners' ||
      path.name === 'orca.yaml' ||
      hasAny(path, PERMISSION_WORDS) ||
      startsAny(path, PERMISSION_STEMS)
  },
  {
    label: 'login/autenticação',
    matches: (path) => hasAny(path, LOGIN_WORDS) || startsAny(path, LOGIN_STEMS)
  },
  {
    label: 'workflow',
    matches: (path) =>
      /(^|\/)(\.github\/(workflows|actions)\/|\.circleci\/)/.test(path.full) ||
      path.name === '.gitlab-ci.yml'
  }
]

/** The rest of the built-in list, replaced by the repository's own `approval.sensitivePaths`. */
const DEFAULT_RULES: readonly Rule[] = [
  { label: 'migrations', matches: (path) => hasAny(path, MIGRATION_WORDS) },
  { label: 'SQL', matches: (path) => path.name.endsWith('.sql') }
]

export function classifyPackageTier(input: {
  kind: PackageKind
  /** Repository-relative, "/" separated; both sides of a rename. */
  changedPaths: readonly string[]
  /** The workspace's folder inside the repository, "/" terminated; its patterns may omit it. */
  prefix?: string
  /** `approval.sensitivePaths` in force; null when the base branch declares none. */
  declared: { base: readonly string[] | null; commit: readonly string[] | null }
}): PackageTier {
  const { base, commit } = input.declared
  const rules: Rule[] = [...ALWAYS_RULES]
  // Only the base branch may drop the built-in list: a branch must not lower its own tier.
  if (base === null) {
    rules.push(...DEFAULT_RULES)
  }
  for (const pattern of new Set([...(base ?? []), ...(commit ?? [])])) {
    const matches = compileSensitivePath(pattern)
    rules.push({
      label: `sensitivePaths "${pattern}"`,
      matches: (path) => matches(path.full) || matches(path.local)
    })
  }
  const paths = input.changedPaths.map((changed) => {
    const name = changed.slice(changed.lastIndexOf('/') + 1).toLowerCase()
    const { prefix } = input
    const local = prefix && changed.startsWith(prefix) ? changed.slice(prefix.length) : changed
    return { name, full: changed, local, ...wordsOf(changed) }
  })
  const reasons = SENSITIVE_KINDS.includes(input.kind) ? [`tipo: ${input.kind}`] : []
  for (const rule of rules) {
    const hits = paths.filter((path) => rule.matches(path))
    reasons.push(...hits.slice(0, MAX_PATHS_PER_RULE).map((path) => `${rule.label}: ${path.full}`))
    if (hits.length > MAX_PATHS_PER_RULE) {
      reasons.push(`${rule.label}: +${hits.length - MAX_PATHS_PER_RULE} arquivos`)
    }
  }
  return { tier: reasons.length > 0 ? 2 : 1, reasons }
}

import type { PackageKind } from './change-package'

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
  'vault'
]
const PERMISSION_WORDS = [
  'permission',
  'permissions',
  'permissao',
  'permissoes',
  'rbac',
  'acl',
  'rls'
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
  'authorization',
  'authorize',
  'autenticacao',
  'autorizacao'
]
const MIGRATION_WORDS = ['migration', 'migrations', 'migrate', 'migracao', 'migracoes']

type Path = { name: string; full: string; words: Set<string> }

// Whole words, so `author.ts` is not a login file; `signIn` and `log-in` still are.
function wordsOf(path: string): Set<string> {
  const words = new Set<string>()
  for (const segment of path.split('/')) {
    const parts = segment
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/)
      .filter(Boolean)
      .map((part) => part.toLowerCase())
    for (const [index, part] of parts.entries()) {
      words.add(part)
      words.add(part + (parts[index + 1] ?? ''))
    }
  }
  return words
}

const hasAny = (path: Path, words: readonly string[]): boolean =>
  words.some((word) => path.words.has(word))

type Rule = { label: string; matches: (path: Path) => boolean }

/** Sensitive whatever the repository declares. */
const ALWAYS_RULES: readonly Rule[] = [
  {
    label: 'segredo/ambiente',
    matches: (path) =>
      /^\.env(rc)?($|\.)|\.env$|\.(pem|key|p12|pfx|jks|keystore)$|^id_(rsa|ed25519|ecdsa)|^\.(netrc|npmrc|pypirc)$/.test(
        path.name
      ) || hasAny(path, SECRET_WORDS)
  },
  {
    label: 'permissão',
    matches: (path) =>
      path.name === 'codeowners' || path.name === 'orca.yaml' || hasAny(path, PERMISSION_WORDS)
  },
  { label: 'login/autenticação', matches: (path) => hasAny(path, LOGIN_WORDS) },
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

function globSource(pattern: string): string {
  let source = ''
  let depth = 0
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]
    if (char === '*' && pattern[index + 1] === '*') {
      const wholeSegment = (index === 0 || pattern[index - 1] === '/') && pattern[index + 2] === '/'
      source += wholeSegment ? '(?:[^/]*/)*' : '.*'
      index += wholeSegment ? 2 : 1
    } else if (char === '*') {
      source += '[^/]*'
    } else if (char === '?') {
      source += '[^/]'
    } else if (char === '{' && pattern.includes('}', index)) {
      depth++
      source += '(?:'
    } else if (char === '}' && depth > 0) {
      depth--
      source += ')'
    } else if (char === ',' && depth > 0) {
      source += '|'
    } else {
      source += char.replace(/[$()*+.?[\]^{|}\\]/, '\\$&')
    }
  }
  // An unclosed brace would not compile; match the pattern as plain text then.
  return depth === 0 ? source : pattern.replace(/[$()*+.?[\]^{|}\\]/g, '\\$&')
}

/** Like a .gitignore entry, ignoring case: a folder covers its files, and a pattern without "/"
 *  matches at any depth. Dot files are not hidden from `*`. */
export function matchesSensitivePath(path: string, pattern: string): boolean {
  const trimmed = pattern
    .toLowerCase()
    .replace(/^(\.?\/)+/, '')
    .replace(/\/+$/, '')
  const regex = new RegExp(`^${globSource(trimmed)}$`, 's')
  const segments = path.toLowerCase().split('/')
  if (!trimmed.includes('/')) {
    return segments.some((segment) => regex.test(segment))
  }
  return segments.some((_, index) => regex.test(segments.slice(0, index + 1).join('/')))
}

export function classifyPackageTier(input: {
  kind: PackageKind
  /** Repository-relative, "/" separated; both sides of a rename. */
  changedPaths: readonly string[]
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
    rules.push({
      label: `sensitivePaths "${pattern}"`,
      matches: (path) => matchesSensitivePath(path.full, pattern)
    })
  }
  const paths = input.changedPaths.map((changed) => {
    const name = changed.slice(changed.lastIndexOf('/') + 1).toLowerCase()
    return { name, full: changed, words: wordsOf(changed) }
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

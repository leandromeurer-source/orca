export const PACKAGE_KINDS = ['code', 'ddl', 'data', 'config', 'docs'] as const

export type PackageKind = (typeof PACKAGE_KINDS)[number]

export type PackageEvalResult = 'PASS' | 'FAIL'

/** Wire codes the package methods refuse with. */
export const PACKAGE_ERROR_CODES = [
  'pacote_nao_encontrado',
  'pacote_ja_existe',
  'pacote_vazio',
  'base_desconhecida',
  'base_invalida',
  'checks_pendentes',
  'checks_alterados',
  'pacote_sem_pass',
  'pacote_substituido',
  'revisor_nao_independente',
  'gate_de_outro_pacote',
  'codigo_de_outro_repositorio',
  'versao_fora_do_intervalo',
  'aprovacao_invalida'
] as const

/** How far ahead of a code's newest version the next one may be. */
export const MAX_PACKAGE_VERSION_STEP = 10

export const MAX_PACKAGE_ROLLBACK_CHARS = 64 * 1024

/** What the repository and `orca checks run` said about the commit when the package was made. */
export type PackageChecks = {
  /** The base branch the package was made against. */
  base_ref: string
  declarado: boolean
  checks_sha256: string | null
  check_run: {
    id: string
    commit_sha: string
    status: 'PASS' | 'FAIL'
    worktree_dirty: boolean
    checks_sha256: string
  } | null
}

export type PackageEvalView = {
  id: string
  packageId: string
  packageSha256: string
  reviewer: string
  result: PackageEvalResult
  notes: string
  checkRunId: string | null
  createdAt: string
}

export type ChangePackageView = {
  id: string
  runId: string
  taskId: string
  code: string
  version: number
  kind: PackageKind
  title: string
  baseSha: string
  commitSha: string
  contentSha256: string
  checks: PackageChecks
  rollbackPlan: string
  tier: 1 | 2 | null
  tierReasons: string[] | null
  proposedBy: string
  createdAt: string
  /** The highest newer version of the same code; its evaluation is its own. */
  supersededBy: number | null
  eval: PackageEvalView | null
}

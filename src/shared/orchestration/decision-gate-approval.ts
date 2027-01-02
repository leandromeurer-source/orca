export const GATE_SUBJECT_KINDS = [
  'result',
  'commit',
  'diff',
  'plan',
  'spec',
  'package',
  'other'
] as const

export type GateSubjectKind = (typeof GATE_SUBJECT_KINDS)[number]

export type GateSituation =
  | 'pendente'
  | 'resolvida'
  | 'aprovada'
  | 'negada'
  | 'vencida'
  | 'consumida'

/** Wire codes an approval gate refuses with; `nao_e_aprovacao` is a gate that carries no hash. */
export const GATE_APPROVAL_ERROR_CODES = [
  'nao_encontrado',
  'nao_e_aprovacao',
  'pendente',
  'negado',
  'vencido',
  'ja_usado',
  'conteudo_mudou'
] as const

export const DEFAULT_GATE_EXPIRES_MINUTES = 1440

export const SHORT_SUBJECT_HASH_LENGTH = 12

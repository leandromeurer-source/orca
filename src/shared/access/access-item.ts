/** Inventory of the access a project uses: names and metadata only, never a value. It grants and
 *  blocks nothing. */
export const ACCESS_KINDS = ['secret', 'connector', 'mcp', 'paired_host', 'other'] as const
export const ACCESS_LEVELS = ['read_only', 'file_import', 'write'] as const
export const ACCESS_STATUSES = ['requested', 'active', 'expired', 'revoked'] as const

export type AccessKind = (typeof ACCESS_KINDS)[number]
export type AccessLevel = (typeof ACCESS_LEVELS)[number]
export type AccessStatus = (typeof ACCESS_STATUSES)[number]

/** How close an expiry or review date has to be to ask for attention. */
export const ACCESS_DUE_WINDOW_DAYS = 30

export const ACCESS_ERROR_CODES = [
  'acesso_ja_existe',
  'acesso_nao_encontrado',
  'acesso_invalido',
  'segredo_no_texto'
] as const

export type AccessAttention = 'expired' | 'expiring' | 'review_overdue' | 'review_due' | 'no_review'

export type AccessItemView = {
  id: string
  projectPath: string
  alias: string
  kind: AccessKind
  purpose: string
  accessLevel: AccessLevel
  owner: string
  /** As of today on the host: an item past its expiry date reads expired. */
  status: AccessStatus
  expiresOn: string | null
  reviewOn: string | null
  createdAt: string
  updatedAt: string
  attention: AccessAttention[]
}

export type AccessListResult = {
  items: AccessItemView[]
  /** Secret names declared in orca.yaml that no inventory item carries. */
  undeclared: { projectPath: string; name: string }[]
  /** Projects whose orca.yaml this host could not read, so nothing is said about their names. */
  unchecked: { projectPath: string; reason: string }[]
}

import { stat, realpath } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import {
  ACCESS_DUE_WINDOW_DAYS,
  ACCESS_KINDS,
  ACCESS_LEVELS,
  type AccessAttention,
  type AccessItemView,
  type AccessListResult
} from '#shared/access/access-item'
import { readNodeFileWithinLimit } from '#shared/file-content/node-bounded-file-reader'
import { redactString } from '#shared/observability/redactor'
import { MAX_ORCA_YAML_BYTES } from '#shared/workspace-setup/orca-yaml-file-limit'
import { parseOrcaYamlFile } from '#shared/workspace-setup/orca-yaml'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { orcaYamlPath } from '../../workspace-hooks/orca-yaml-path'
import type { NewAccessItem } from '../orchestration/db/access-items/access-item-store'
import type { AccessItemRow } from '../orchestration/db/orchestration-records'
import { exposeUtcTimestamp } from '../orchestration/db/utc-timestamp'
import { OrchestrationError } from '../orchestration/orchestration-error'

const ALIAS_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/
const MAX_PURPOSE_CHARS = 500
const MAX_OWNER_CHARS = 200

// Key shapes the log redactor does not know, and "senha: x" written out.
const SECRET_SHAPE_RE =
  /\b(sbp_|sb_secret_|sk_live_|rk_live_|AIza|glpat-|npm_)[A-Za-z0-9_-]{8,}|\b(senha|password|segredo|secret|token|chave)\s*[:=]\s*\S/i

// A long run mixing both cases and digits is a generated value, not a name.
function looksLikeSecret(text: string): boolean {
  return (
    redactString(text) !== text ||
    SECRET_SHAPE_RE.test(text) ||
    (text.match(/[A-Za-z0-9+/=_-]{24,}/g) ?? []).some((run) =>
      [/[a-z]/, /[A-Z]/, /\d.*\d.*\d/].every((part) => part.test(run))
    )
  )
}

const invalid = (message: string) => new OrchestrationError('acesso_invalido', message)

/** One spelling per folder, so the CLI and the settings screen find the same rows. */
export async function accessProjectPath(project: string): Promise<string> {
  if (!isAbsolute(project)) {
    throw invalid('--project must be an absolute folder path on this host.')
  }
  const normalized = resolve(project)
  // A missing or unreadable folder keeps its own spelling; `list` reports it as unchecked.
  return realpath(normalized).catch(() => normalized)
}

/** A person's free text is the one place a value could be pasted into; it is refused, not stored.
 *  The message never repeats it. */
function plainText(flag: string, value: string, max: number): string {
  const text = value.trim()
  // oxlint-disable-next-line no-control-regex -- the text is printed in terminals.
  if (!text || text.length > max || /[\u0000-\u001f\u007f-\u009f]/.test(text)) {
    throw invalid(`${flag} must be one line of 1 to ${max} characters.`)
  }
  if (looksLikeSecret(text)) {
    throw new OrchestrationError(
      'segredo_no_texto',
      `${flag} looks like it holds a secret value. The inventory keeps names only.`
    )
  }
  return text
}

function isoDate(flag: string, value: string | undefined): string | null {
  if (value === undefined) {
    return null
  }
  const parsed = new Date(`${value}T00:00:00Z`)
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw invalid(`${flag} must be a real date as YYYY-MM-DD.`)
  }
  return value
}

export function newAccessItem(
  projectPath: string,
  input: {
    alias: string
    kind: string
    purpose: string
    level: string
    owner: string
    expires?: string
    reviewOn?: string
  }
): NewAccessItem {
  const kind = ACCESS_KINDS.find((candidate) => candidate === input.kind)
  if (!kind) {
    throw invalid(`Invalid --kind: expected one of ${ACCESS_KINDS.join(', ')}.`)
  }
  const level = ACCESS_LEVELS.find((candidate) => candidate === input.level)
  if (!level) {
    throw invalid(`Invalid --level: expected one of ${ACCESS_LEVELS.join(', ')}.`)
  }
  const alias = plainText('--alias', input.alias, 128)
  if (!ALIAS_RE.test(alias)) {
    throw invalid('--alias is a name: letters, numbers, "_", ".", ":" or "-", up to 128.')
  }
  return {
    project_path: projectPath,
    alias,
    kind,
    access_level: level,
    purpose: plainText('--purpose', input.purpose, MAX_PURPOSE_CHARS),
    owner: plainText('--owner', input.owner, MAX_OWNER_CHARS),
    // A past date is accepted: the inventory records what exists, and it reads as expired.
    expires_on: isoDate('--expires', input.expires),
    review_on: isoDate('--review-on', input.reviewOn)
  }
}

/** The host's calendar date, as YYYY-MM-DD. */
export function hostToday(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function daysAfter(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

export function accessItemView(row: AccessItemRow, today = hostToday()): AccessItemView {
  // The expiry date itself is still valid.
  const expired = row.status === 'expired' || (row.expires_on !== null && row.expires_on < today)
  const status = row.status === 'revoked' ? 'revoked' : expired ? 'expired' : row.status
  const horizon = daysAfter(today, ACCESS_DUE_WINDOW_DAYS)
  const attention: AccessAttention[] = []
  if (status !== 'revoked') {
    if (expired) {
      attention.push('expired')
    } else if (row.expires_on !== null && row.expires_on <= horizon) {
      attention.push('expiring')
    }
    if (row.review_on === null) {
      attention.push('no_review')
    } else if (row.review_on < today) {
      attention.push('review_overdue')
    } else if (row.review_on <= horizon) {
      attention.push('review_due')
    }
  }
  return {
    id: row.id,
    projectPath: row.project_path,
    alias: row.alias,
    kind: row.kind,
    purpose: row.purpose,
    accessLevel: row.access_level,
    owner: row.owner,
    status,
    expiresOn: row.expires_on,
    reviewOn: row.review_on,
    createdAt: exposeUtcTimestamp(row.created_at) ?? row.created_at,
    updatedAt: exposeUtcTimestamp(row.updated_at) ?? row.updated_at,
    attention
  }
}

/** Secret names each project's orca.yaml declares that its inventory lacks. Only names are read. */
export async function undeclaredSecrets(
  projectPaths: readonly string[],
  rows: readonly AccessItemRow[],
  /** Projects on another host: a folder of the same name here is not theirs. */
  remotePaths: ReadonlySet<string>
): Promise<Pick<AccessListResult, 'undeclared' | 'unchecked'>> {
  const undeclared: AccessListResult['undeclared'] = []
  const unchecked: AccessListResult['unchecked'] = []
  for (const projectPath of projectPaths) {
    // A revoked entry still declared is a use nobody accounts for.
    const known = new Set(
      rows
        .filter((row) => row.project_path === projectPath && row.status !== 'revoked')
        .map((row) => row.alias)
    )
    const names = remotePaths.has(projectPath)
      ? 'project on another host'
      : await declaredSecretNames(projectPath)
    if (typeof names === 'string') {
      unchecked.push({ projectPath, reason: names })
      continue
    }
    undeclared.push(
      ...names
        .filter((name) => !known.has(name))
        .map((name) => ({
          projectPath,
          name: looksLikeSecret(name) ? '(nome com aparência de segredo)' : name
        }))
    )
  }
  return { undeclared, unchecked }
}

/** The names, or why they could not be read. */
async function declaredSecretNames(projectPath: string): Promise<string[] | string> {
  try {
    await stat(projectPath)
  } catch {
    return 'folder not found on this host'
  }
  try {
    const { buffer } = await readNodeFileWithinLimit(
      orcaYamlPath(projectPath),
      MAX_ORCA_YAML_BYTES,
      { regularFileOnly: true }
    )
    const hooks = parseOrcaYamlFile(buffer.toString('utf-8'))
    return hooks === undefined
      ? 'orca.yaml could not be parsed'
      : (hooks?.secrets ?? []).map((secret) => secret.name)
  } catch (error) {
    return isENOENT(error) ? [] : 'orca.yaml could not be read'
  }
}

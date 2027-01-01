import {
  DEFAULT_GATE_EXPIRES_MINUTES,
  GATE_SUBJECT_KINDS,
  type GateSituation,
  type GateSubjectKind
} from '#shared/orchestration/decision-gate-approval'
import { OrchestrationError } from '../../orchestration-error'
import type { DecisionGateRow } from '../orchestration-records'
import { exposeUtcTimestamp, toSqliteUtcTimestamp } from '../utc-timestamp'

const SHA256_RE = /^[0-9a-f]{64}$/i
// Past this SQLite's date math returns NULL, which would read as "never expires".
const MAX_EXPIRES_MINUTES = 10 * 365 * 24 * 60
const MAX_SUBJECT_REF_LENGTH = 200

export type GateApproval = {
  sha256: string
  kind: GateSubjectKind
  ref: string | null
  option: string
  /** Zero never expires. */
  expiresMinutes: number
}

export type GateApprovalInput = {
  subject?: string
  subjectKind?: string
  subjectRef?: string
  approvalOption?: string
  expiresMinutes?: number
}

function invalid(message: string): OrchestrationError {
  return new OrchestrationError('invalid_argument', message)
}

export function normalizeSubjectHash(value: string): string {
  if (!SHA256_RE.test(value)) {
    throw invalid('Invalid --subject: expected a SHA-256 hash (64 hexadecimal characters).')
  }
  return value.toLowerCase()
}

function subjectKind(value: string): GateSubjectKind {
  const kind = GATE_SUBJECT_KINDS.find((candidate) => candidate === value)
  if (!kind) {
    throw invalid(`Invalid --subject-kind: expected one of ${GATE_SUBJECT_KINDS.join(', ')}.`)
  }
  return kind
}

/** Undefined is a common gate, which takes none of the approval fields. */
export function parseGateApproval(
  input: GateApprovalInput,
  options: string[] | undefined
): GateApproval | undefined {
  const { subject, approvalOption, subjectRef } = input
  if (subject === undefined) {
    const stray = (
      [
        ['--subject-kind', input.subjectKind],
        ['--subject-ref', subjectRef],
        ['--approval-option', approvalOption],
        ['--expires-minutes', input.expiresMinutes]
      ] as const
    ).find(([, value]) => value !== undefined)
    if (stray) {
      throw invalid(`${stray[0]} requires --subject.`)
    }
    return undefined
  }
  const sha256 = normalizeSubjectHash(subject)
  if (!approvalOption?.trim()) {
    throw invalid('--subject requires --approval-option.')
  }
  if (options?.length && !options.includes(approvalOption)) {
    throw invalid('--approval-option must be one of --options.')
  }
  const expiresMinutes = input.expiresMinutes ?? DEFAULT_GATE_EXPIRES_MINUTES
  if (
    !Number.isInteger(expiresMinutes) ||
    expiresMinutes < 0 ||
    expiresMinutes > MAX_EXPIRES_MINUTES
  ) {
    throw invalid(`--expires-minutes must be an integer from 0 to ${MAX_EXPIRES_MINUTES}.`)
  }
  if (subjectRef !== undefined && subjectRef.length > MAX_SUBJECT_REF_LENGTH) {
    throw invalid(`--subject-ref is limited to ${MAX_SUBJECT_REF_LENGTH} characters.`)
  }
  return {
    sha256,
    kind: subjectKind(input.subjectKind ?? 'other'),
    ref: subjectRef || null,
    option: approvalOption,
    expiresMinutes
  }
}

export function gateSituation(gate: DecisionGateRow, now = Date.now()): GateSituation {
  if (gate.consumed_at) {
    return 'consumida'
  }
  const expired = gate.expires_at !== null && gate.expires_at <= toSqliteUtcTimestamp(now)
  if (gate.status === 'pending') {
    return expired ? 'vencida' : 'pendente'
  }
  if (gate.status === 'timeout') {
    return 'vencida'
  }
  if (gate.approval_option === null) {
    return 'resolvida'
  }
  if (gate.resolution !== gate.approval_option) {
    return 'negada'
  }
  return expired ? 'vencida' : 'aprovada'
}

export function gateExpiredError(gate: DecisionGateRow): OrchestrationError {
  const expiresAt = exposeUtcTimestamp(gate.expires_at)
  return new OrchestrationError(
    'vencido',
    `Gate ${gate.id} expired at ${expiresAt}. Create a new gate for the Task.`,
    { gateId: gate.id, expiresAt }
  )
}
/** Why a consume claimed nothing, checked in the order the refusals are documented. */
export function gateConsumeRefusal(
  gateId: string,
  gate: DecisionGateRow | undefined
): OrchestrationError {
  const refuse = (code: string, message: string) =>
    new OrchestrationError(code, message, { gateId })
  if (!gate) {
    return refuse('nao_encontrado', `Gate not found: ${gateId}`)
  }
  if (gate.approval_option === null) {
    return refuse('nao_e_aprovacao', `Gate ${gateId} carries no subject hash to consume.`)
  }
  const situation = gateSituation(gate)
  if (gate.status === 'pending' && situation === 'pendente') {
    return refuse('pendente', `Gate ${gateId} is still waiting for an answer.`)
  }
  if (gate.status === 'resolved' && gate.resolution !== gate.approval_option) {
    return refuse('negado', `Gate ${gateId} was not approved.`)
  }
  if (situation === 'vencida') {
    return gateExpiredError(gate)
  }
  if (situation === 'consumida') {
    return refuse(
      'ja_usado',
      `Gate ${gateId} was already consumed at ${exposeUtcTimestamp(gate.consumed_at)}.`
    )
  }
  return refuse(
    'conteudo_mudou',
    `The content changed: --subject does not match the hash approved on gate ${gateId}.`
  )
}

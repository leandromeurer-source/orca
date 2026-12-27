import type { ClaudeStatusLineForm } from '../../../../agent-usage/rate-limits/claude-statusline-rate-limits'
import type { AgentStatusContextUsage } from '../../../../agent-status/contracts/agent-status-types'

export type ClaudeStatusLineConversationUsage = {
  paneKey: string
  sessionId: string
  contextUsage?: AgentStatusContextUsage
  costUsd?: number
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonNegativeInteger(value: unknown): number | undefined {
  const n = finiteNumber(value)
  return n !== undefined && n >= 0 ? Math.round(n) : undefined
}

function currentContextTokens(currentUsage: unknown): number | undefined {
  if (!isRecord(currentUsage)) {
    return undefined
  }
  const parts = [
    'input_tokens',
    'output_tokens',
    'cache_creation_input_tokens',
    'cache_read_input_tokens'
  ].map((key) => finiteNumber(currentUsage[key]))
  if (!parts.some((part) => part !== undefined)) {
    return undefined
  }
  return parts.reduce<number>((sum, part) => sum + (part ?? 0), 0)
}

function readContextUsage(payload: object): AgentStatusContextUsage | undefined {
  const context = 'context_window' in payload ? payload.context_window : undefined
  if (!isRecord(context)) {
    return undefined
  }
  const windowTokens =
    nonNegativeInteger(context.context_window_size) &&
    nonNegativeInteger(context.context_window_size)! > 0
      ? nonNegativeInteger(context.context_window_size)
      : undefined
  const rawUsed = finiteNumber(context.used_percentage)
  let usedTokens = currentContextTokens(context.current_usage)
  let usedPercent = rawUsed !== undefined && rawUsed >= 0 && rawUsed <= 100 ? rawUsed : undefined
  if (usedPercent === undefined && usedTokens !== undefined && windowTokens !== undefined) {
    usedPercent = (usedTokens / windowTokens) * 100
  }
  if (usedPercent === undefined) {
    return undefined
  }
  usedPercent = Math.round(Math.min(100, Math.max(0, usedPercent)) * 10) / 10
  if (usedTokens === undefined && windowTokens !== undefined) {
    usedTokens = Math.round((usedPercent / 100) * windowTokens)
  }
  return {
    usedPercent,
    ...(usedTokens !== undefined ? { usedTokens } : {}),
    ...(windowTokens !== undefined ? { windowTokens } : {})
  }
}

function readCostUsd(payload: object): number | undefined {
  const cost = 'cost' in payload ? payload.cost : undefined
  if (!isRecord(cost)) {
    return undefined
  }
  const value = finiteNumber(cost.total_cost_usd)
  return value !== undefined && value >= 0 && value <= 10_000_000
    ? Math.round(value * 1_000_000) / 1_000_000
    : undefined
}

/** Read the reporting pane's context window and cumulative cost from Claude's status line. */
export function readClaudeStatusLineUsage({
  fields,
  payload
}: ClaudeStatusLineForm): ClaudeStatusLineConversationUsage | null {
  const paneKey =
    'paneKey' in fields && typeof fields.paneKey === 'string' ? fields.paneKey.trim() : ''
  const sessionId =
    'session_id' in payload && typeof payload.session_id === 'string'
      ? payload.session_id.trim()
      : ''
  if (!paneKey || !sessionId) {
    return null
  }
  const contextUsage = readContextUsage(payload)
  const costUsd = readCostUsd(payload)
  if (!contextUsage && costUsd === undefined) {
    return null
  }
  return {
    paneKey,
    sessionId,
    ...(contextUsage ? { contextUsage } : {}),
    ...(costUsd !== undefined ? { costUsd } : {})
  }
}

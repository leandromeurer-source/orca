import type { AgentJournalRenderItem } from '../../agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../agent-session/lifecycle/records/agent-session-turn-record'

/** Token totals summed from the turn facts stored on this conversation's journal. */
export type ConversationTokenTotals = {
  inputTokens: number
  cacheCreationInputTokens: number
  cacheReadInputTokens: number
  outputTokens: number
}

type ModelRate = { input: number; output: number; cacheRead: number; cacheWrite: number }

// USD per 1M tokens. Mirrors the Claude and Codex tables the main process uses for the usage screen.
const CLAUDE_RATES: Record<string, ModelRate> = {
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-7': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-6': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-1': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  'claude-opus-4': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  'claude-sonnet-4-5': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  'claude-sonnet-4': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  'claude-sonnet-3-7': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  'claude-sonnet-3-5': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  'claude-haiku-3-5': { input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1 },
  'claude-haiku-3': { input: 0.25, output: 1.25, cacheRead: 0.03, cacheWrite: 0.3 }
}

const CODEX_RATES: Record<string, ModelRate> = {
  'gpt-5': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  'gpt-5.1': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  'gpt-5.1-codex': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  'gpt-5.1-codex-max': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
  'gpt-5.1-codex-mini': { input: 0.25, output: 2, cacheRead: 0.025, cacheWrite: 0.3125 },
  'gpt-5.2': { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 2.1875 },
  'gpt-5.2-codex': { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 2.1875 },
  'gpt-5.3': { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 2.1875 },
  'gpt-5.3-codex': { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 2.1875 },
  'gpt-5.4': { input: 2.5, output: 15, cacheRead: 0.25, cacheWrite: 3.125 },
  'gpt-5.4-mini': { input: 0.75, output: 4.5, cacheRead: 0.075, cacheWrite: 0.9375 },
  'gpt-5.4-nano': { input: 0.2, output: 1.25, cacheRead: 0.02, cacheWrite: 0.25 },
  'gpt-5.5': { input: 5, output: 30, cacheRead: 0.5, cacheWrite: 6.25 },
  'gpt-5.6-sol': { input: 5, output: 30, cacheRead: 0.5, cacheWrite: 6.25 },
  'gpt-5.6-terra': { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2.5 },
  'gpt-5.6-luna': { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25 },
  'gpt-6-astra': { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  'gpt-6-sol': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'gpt-6.1-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'gpt-6.1-terra': { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25 },
  'gpt-6.2-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'gpt-6.2-astra': { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
  'gpt-6.3-astra': { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
  'gpt-6-luna': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 }
}

function emptyTotals(): ConversationTokenTotals {
  return {
    inputTokens: 0,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
    outputTokens: 0
  }
}

/** Sum every estimated usage fact on the loaded turns; null until one exists. */
export function sumConversationTokenUsage(
  items: readonly AgentJournalRenderItem[]
): ConversationTokenTotals | null {
  let totals: ConversationTokenTotals | null = null
  for (const item of items) {
    const used = readAgentJournalTurn(item.body)?.contextUsage?.used
    if (used?.kind !== 'estimate') {
      continue
    }
    totals ??= emptyTotals()
    totals.inputTokens += used.usage.inputTokens
    totals.cacheCreationInputTokens += used.usage.cacheCreationInputTokens
    totals.cacheReadInputTokens += used.usage.cacheReadInputTokens
    totals.outputTokens += used.usage.outputTokens
  }
  return totals
}

export function totalConversationTokens(totals: ConversationTokenTotals): number {
  return (
    totals.inputTokens +
    totals.cacheCreationInputTokens +
    totals.cacheReadInputTokens +
    totals.outputTokens
  )
}

function normalizeModelName(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(/\([^()]*\)/g, '')
    .replace(/-(\d{4})-(\d{2})-(\d{2})$/g, '')
    .replace(/-(minimal|low|medium|high|xhigh|auto|none|max|ultra)$/g, '')
    .replace(/-(1m|fast)$/g, '')
    .trim()
}

function prefixIfNeeded(model: string): string {
  return /^(sonnet|opus|haiku|fable|mythos)-/.test(model) ? `claude-${model}` : model
}

function findRate(rates: Record<string, ModelRate>, model: string): ModelRate | null {
  const normalized = normalizeModelName(model)
  const candidates = [prefixIfNeeded(normalized), normalized]
  for (const candidate of candidates) {
    if (Object.hasOwn(rates, candidate)) {
      return rates[candidate]
    }
  }
  let best: string | null = null
  for (const key of Object.keys(rates)) {
    const matches = candidates.some(
      (candidate) => candidate.startsWith(`${key}-`) || key.startsWith(`${candidate}-`)
    )
    if (matches && (!best || key.length > best.length)) {
      best = key
    }
  }
  return best ? rates[best] : null
}

/** USD estimate for the conversation's loaded turns; null when the model has no price here. */
export function estimateConversationCostUsd(args: {
  agent: string
  model: string | null | undefined
  totals: ConversationTokenTotals | null
}): number | null {
  const { agent, model, totals } = args
  if (!model || !totals) {
    return null
  }
  const rates =
    agent === 'claude'
      ? findRate(CLAUDE_RATES, model)
      : agent === 'codex'
        ? findRate(CODEX_RATES, model)
        : null
  if (!rates) {
    return null
  }
  const usd =
    (totals.inputTokens * rates.input +
      totals.cacheCreationInputTokens * rates.cacheWrite +
      totals.cacheReadInputTokens * rates.cacheRead +
      totals.outputTokens * rates.output) /
    1_000_000
  return usd
}

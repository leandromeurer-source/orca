// oxlint-disable typescript/consistent-type-assertions -- SAFETY: minimal journal/fixture rows are read by the typed helper under test
import { describe, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../agent-session/journal/agent-session-journal-types'
import { estimateConversationCostUsd, sumConversationTokenUsage } from './conversation-cost'

function turnItem(usage: {
  inputTokens: number
  cacheCreationInputTokens: number
  cacheReadInputTokens: number
  outputTokens: number
}): AgentJournalRenderItem {
  return {
    itemId: 'turn-1',
    sequence: 1,
    observedAt: 1,
    body: {
      kind: 'turn',
      turnId: 'turn-1',
      state: 'completed',
      contextUsage: {
        used: { kind: 'estimate', usage, capturedAt: 1 },
        window: { tokens: 200000, capturedAt: 1 }
      }
    }
  } as unknown as AgentJournalRenderItem
}

const million = {
  inputTokens: 1_000_000,
  cacheCreationInputTokens: 1_000_000,
  cacheReadInputTokens: 1_000_000,
  outputTokens: 1_000_000
}

describe('conversation cost estimate', () => {
  it('sums every turn estimate and ignores report-only facts', () => {
    const items = [
      turnItem(million),
      turnItem(million),
      {
        itemId: 'report-only',
        sequence: 2,
        observedAt: 2,
        body: {
          kind: 'turn',
          turnId: 'turn-2',
          state: 'completed',
          contextUsage: {
            used: {
              kind: 'report',
              model: 'claude-sonnet-5-6',
              usedTokens: 1000,
              windowTokens: 200000,
              percentage: 1,
              capturedAt: 2,
              categories: []
            }
          }
        }
      } as unknown as AgentJournalRenderItem
    ]
    expect(sumConversationTokenUsage(items)).toEqual({
      inputTokens: 2_000_000,
      cacheCreationInputTokens: 2_000_000,
      cacheReadInputTokens: 2_000_000,
      outputTokens: 2_000_000
    })
  })

  it('prices Claude tokens with input, output, cache read and cache write rates', () => {
    const totals = sumConversationTokenUsage([turnItem(million)])
    expect(
      estimateConversationCostUsd({ agent: 'claude', model: 'claude-sonnet-5-6', totals })
    ).toBeCloseTo(14.6, 6)
  })

  it('prices Codex tokens with cached input and cache write rates', () => {
    const totals = sumConversationTokenUsage([turnItem(million)])
    expect(
      estimateConversationCostUsd({ agent: 'codex', model: 'gpt-6.1-terra', totals })
    ).toBeCloseTo(7.3, 6)
  })

  it('returns no cost for models without a price entry', () => {
    const totals = sumConversationTokenUsage([turnItem(million)])
    expect(
      estimateConversationCostUsd({ agent: 'claude', model: 'modelo-desconhecido', totals })
    ).toBeNull()
  })
})

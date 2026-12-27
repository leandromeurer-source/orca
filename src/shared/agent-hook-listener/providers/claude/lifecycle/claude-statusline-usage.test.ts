import { describe, expect, it } from 'vitest'
import { readClaudeStatusLineUsage } from './claude-statusline-usage'

describe('readClaudeStatusLineUsage', () => {
  it('reads context window percentage, current tokens and cost', () => {
    expect(
      readClaudeStatusLineUsage({
        fields: { paneKey: 'tab:leaf' },
        payload: {
          session_id: 'session-1',
          context_window: {
            context_window_size: 200_000,
            used_percentage: 12.4,
            current_usage: {
              input_tokens: 10_000,
              output_tokens: 2_000,
              cache_creation_input_tokens: 8_000,
              cache_read_input_tokens: 5_000
            }
          },
          cost: { total_cost_usd: 0.1234567 }
        }
      })
    ).toEqual({
      paneKey: 'tab:leaf',
      sessionId: 'session-1',
      contextUsage: { usedPercent: 12.4, usedTokens: 25_000, windowTokens: 200_000 },
      costUsd: 0.123457
    })
  })

  it('derives the percentage from tokens when Claude omits it', () => {
    expect(
      readClaudeStatusLineUsage({
        fields: { paneKey: 'tab:leaf' },
        payload: {
          session_id: 'session-1',
          context_window: {
            context_window_size: 100_000,
            current_usage: { input_tokens: 50_000 }
          }
        }
      })
    ).toEqual({
      paneKey: 'tab:leaf',
      sessionId: 'session-1',
      contextUsage: { usedPercent: 50, usedTokens: 50_000, windowTokens: 100_000 }
    })
  })

  it('ignores malformed context and cost values', () => {
    expect(
      readClaudeStatusLineUsage({
        fields: { paneKey: 'tab:leaf' },
        payload: {
          session_id: 'session-1',
          context_window: { used_percentage: 250, window_size: 'big' },
          cost: { total_cost_usd: -3 }
        }
      })
    ).toBeNull()
  })
})

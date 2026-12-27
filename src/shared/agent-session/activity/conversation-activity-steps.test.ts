// oxlint-disable typescript/consistent-type-assertions -- SAFETY: minimal journal/fixture rows are read by the typed helper under test
import { describe, expect, it } from 'vitest'
import { classifyShellCommand, conversationActivitySteps } from './conversation-activity-steps'
import type { AgentJournalRenderItem } from '../journal/agent-session-journal-types'

describe('classifyShellCommand', () => {
  it.each([
    ['pnpm test milho', 'tests'],
    ['npm test -- --watch', 'tests'],
    ['pnpm install', 'install'],
    ['git status', 'gitStatus'],
    ['git diff --stat', 'gitDiff'],
    ['rg milho src', 'search'],
    ['rm -rf tmp', 'deleteFiles'],
    ['ls -la', 'listFiles'],
    ['comando estranho --x', 'other']
  ] as const)('%s -> %s', (command, kind) => {
    expect(classifyShellCommand(command)).toBe(kind)
  })
})

describe('conversationActivitySteps', () => {
  it('maps tool calls and pending questions into the timeline', () => {
    const items = [
      {
        itemId: 'tool-1',
        sequence: 1,
        observedAt: 10,
        body: {
          kind: 'tool-call',
          name: 'Bash',
          input: { command: 'pnpm test milho' },
          state: 'running'
        }
      },
      {
        itemId: 'ask-1',
        sequence: 2,
        observedAt: 20,
        body: {
          kind: 'approval',
          title: 'Apagar arquivos temporários',
          detail: null,
          options: [],
          resolution: {
            state: 'pending',
            selectedOptionId: null,
            resolvedBy: null,
            resolvedAt: null
          }
        }
      }
    ] as unknown as AgentJournalRenderItem[]
    expect(conversationActivitySteps(items)).toEqual([
      {
        id: 'tool-1',
        category: 'command',
        tool: 'Bash',
        subject: 'pnpm test milho',
        command: 'pnpm test milho',
        state: 'running',
        at: 10
      },
      {
        id: 'ask-1',
        category: 'ask',
        tool: 'approval',
        subject: 'Apagar arquivos temporários',
        state: 'running',
        at: 20
      }
    ])
  })
})

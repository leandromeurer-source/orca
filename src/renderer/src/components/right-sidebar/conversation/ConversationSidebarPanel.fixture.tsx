import { defineFixture } from '../../../component-fixtures/component-fixture'
import { ConversationSidebarPanel } from './ConversationSidebarPanel'
import {
  clearConversationInfo,
  publishConversationInfo
} from '@/lib/native-chat/conversation-info-registry'

const filledInfo = {
  sessionId: 'fixture-session',
  origin: 'native' as const,
  agent: 'claude',
  model: 'claude-sonnet-5-6',
  working: true,
  contextUsage: {
    usedTokens: 124000,
    windowTokens: 200000,
    percentage: 62,
    estimated: false,
    rows: []
  },
  tokens: {
    inputTokens: 90000,
    cacheCreationInputTokens: 20000,
    cacheReadInputTokens: 600000,
    outputTokens: 12000
  },
  costUsd: 0.42,
  activitySteps: [],
  compact: async () => ({ handled: true, accepted: true, error: null })
}

export const filled = defineFixture({
  width: 300,
  setup: () => {
    publishConversationInfo(filledInfo)
  },
  render: () => (
    <div className="h-[540px] bg-worktree-sidebar">
      <ConversationSidebarPanel />
    </div>
  )
})

export const empty = defineFixture({
  width: 300,
  setup: () => {
    clearConversationInfo('fixture-session')
  },
  render: () => (
    <div className="h-[360px] bg-worktree-sidebar">
      <ConversationSidebarPanel />
    </div>
  )
})

export const unpriced = defineFixture({
  width: 300,
  setup: () => {
    publishConversationInfo({ ...filledInfo, costUsd: null, model: 'modelo-sem-preco' })
  },
  render: () => (
    <div className="h-[540px] bg-worktree-sidebar">
      <ConversationSidebarPanel />
    </div>
  )
})

export const terminal = defineFixture({
  width: 300,
  setup: () => {
    publishConversationInfo({
      sessionId: 'terminal:tab:leaf',
      origin: 'terminal',
      agent: 'claude',
      model: 'claude-sonnet-5-6',
      working: true,
      contextUsage: {
        usedTokens: 31000,
        windowTokens: 200000,
        percentage: 15.5,
        estimated: false,
        rows: []
      },
      tokens: null,
      costUsd: 1.2345,
      activitySteps: [],
      compact: null
    })
  },
  render: () => (
    <div className="h-[540px] bg-worktree-sidebar">
      <ConversationSidebarPanel />
    </div>
  )
})

export const terminalUnreported = defineFixture({
  width: 300,
  setup: () => {
    publishConversationInfo({
      sessionId: 'terminal:tab:leaf',
      origin: 'terminal',
      agent: 'codex',
      model: null,
      working: false,
      contextUsage: null,
      tokens: null,
      costUsd: null,
      activitySteps: [],
      compact: null
    })
  },
  render: () => (
    <div className="h-[540px] bg-worktree-sidebar">
      <ConversationSidebarPanel />
    </div>
  )
})

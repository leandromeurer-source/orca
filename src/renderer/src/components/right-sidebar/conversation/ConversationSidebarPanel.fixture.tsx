import { defineFixture } from '../../../component-fixtures/component-fixture'
import { ConversationSidebarPanel } from './ConversationSidebarPanel'
import {
  clearConversationInfo,
  publishConversationInfo
} from '@/lib/native-chat/conversation-info-registry'

const filledInfo = {
  sessionId: 'fixture-session',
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

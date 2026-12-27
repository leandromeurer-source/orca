import { defineFixture } from '../../../component-fixtures/component-fixture'
import { ConversationTerminalPanel } from './ConversationTerminalPanel'
import { publishConversationInfo } from '@/lib/native-chat/conversation-info-registry'
import type { ConversationActivityStep } from '#shared/agent-session/activity/conversation-activity-steps'

const now = Date.now()
const steps: ConversationActivityStep[] = [
  {
    id: 'a',
    category: 'command',
    tool: 'Bash',
    subject: 'pnpm test milho',
    command: 'pnpm test milho',
    state: 'done',
    at: now - 120000
  },
  {
    id: 'b',
    category: 'command',
    tool: 'Bash',
    subject: 'npm run lint',
    command: 'npm run lint',
    state: 'failed',
    at: now - 60000
  },
  {
    id: 'c',
    category: 'command',
    tool: 'Bash',
    subject: 'pnpm test milho',
    command: 'pnpm test milho',
    state: 'running',
    at: now - 8000
  }
]

export const filled = defineFixture({
  width: 340,
  setup: () => {
    publishConversationInfo({
      sessionId: 'fixture-terminal',
      origin: 'native' as const,
      agent: 'claude',
      model: 'claude-sonnet-5-6',
      working: true,
      contextUsage: null,
      tokens: null,
      costUsd: null,
      activitySteps: steps,
      compact: async () => ({ handled: true, accepted: true, error: null })
    })
  },
  render: () => (
    <div className="h-[420px] bg-worktree-sidebar">
      <ConversationTerminalPanel />
    </div>
  )
})

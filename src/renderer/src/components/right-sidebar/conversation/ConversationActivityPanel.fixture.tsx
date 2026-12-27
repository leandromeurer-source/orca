import { defineFixture } from '../../../component-fixtures/component-fixture'
import { ConversationActivityPanel } from './ConversationActivityPanel'
import {
  clearConversationInfo,
  publishConversationInfo
} from '@/lib/native-chat/conversation-info-registry'
import type { ConversationActivityStep } from '#shared/agent-session/activity/conversation-activity-steps'

const now = Date.now()
const steps: ConversationActivityStep[] = [
  {
    id: '1',
    category: 'read',
    tool: 'read_file',
    subject: 'milho/precos.ts',
    state: 'done',
    at: now - 240000
  },
  {
    id: '2',
    category: 'command',
    tool: 'Bash',
    subject: 'npm run lint',
    command: 'npm run lint',
    state: 'failed',
    at: now - 180000
  },
  {
    id: '3',
    category: 'edit',
    tool: 'apply_patch',
    subject: 'milho/precos.ts',
    state: 'done',
    at: now - 120000
  },
  {
    id: '4',
    category: 'command',
    tool: 'Bash',
    subject: 'pnpm test milho',
    command: 'pnpm test milho',
    state: 'running',
    at: now - 15000
  },
  {
    id: '5',
    category: 'ask',
    tool: 'approval',
    subject: 'Apagar 3 arquivos temporários',
    state: 'running',
    at: now - 5000
  }
]

const info = {
  sessionId: 'fixture-activity',
  origin: 'native' as const,
  agent: 'claude',
  model: 'claude-sonnet-5-6',
  working: true,
  contextUsage: null,
  tokens: null,
  costUsd: null,
  activitySteps: steps,
  compact: async () => ({ handled: true, accepted: true, error: null })
}

export const filled = defineFixture({
  width: 320,
  setup: () => {
    publishConversationInfo(info)
  },
  render: () => (
    <div className="h-[560px] bg-worktree-sidebar">
      <ConversationActivityPanel />
    </div>
  )
})

export const empty = defineFixture({
  width: 320,
  setup: () => {
    clearConversationInfo('fixture-activity')
  },
  render: () => (
    <div className="h-[360px] bg-worktree-sidebar">
      <ConversationActivityPanel />
    </div>
  )
})

import { useEffect, useRef } from 'react'
import type { NativeChatContextUsageSummary } from '#shared/native-chat/native-chat-context-usage-summary'
import { terminalActivitySteps } from '#shared/agent-session/activity/conversation-activity-steps'
import { isTerminalLeafId, makePaneKey } from '#shared/workspace-layout/stable-pane-id'
import { useAppStoreEntry, useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import {
  clearConversationInfo,
  publishConversationInfo
} from '@/lib/native-chat/conversation-info-registry'

const FRONT_TAB_FIELDS = [
  'activeView',
  'activeWorkspaceKey',
  'activeWorktreeId',
  'activeGroupIdByWorktree',
  'groupsByWorktree',
  'unifiedTabsByWorktree'
] as const

/** Publishes the active terminal agent's context, cost and steps to the right sidebar. */
export function TerminalConversationInfoBridge(): null {
  const front = useAppStoreFields(FRONT_TAB_FIELDS, selectFrontTab)
  const terminalId = front?.contentType === 'terminal' ? front.entityId : null
  const leaf = useAppStoreEntry(
    'terminalLayoutsByTabId',
    terminalId,
    (layout) => layout?.activeLeafId
  )
  const paneKey =
    terminalId && leaf && isTerminalLeafId(leaf) ? makePaneKey(terminalId, leaf) : null
  const entry = useAppStoreKey('agentStatusByPaneKey', (statuses) =>
    paneKey ? statuses.get(paneKey) : undefined
  )
  const published = useRef<string | null>(null)

  useEffect(() => {
    const sessionId = paneKey ? `terminal:${paneKey}` : null
    if (!sessionId || !entry?.agentType) {
      if (published.current) {
        clearConversationInfo(published.current)
        published.current = null
      }
      return
    }
    const contextUsage: NativeChatContextUsageSummary | null = entry.contextUsage
      ? {
          usedTokens: entry.contextUsage.usedTokens ?? null,
          windowTokens: entry.contextUsage.windowTokens ?? null,
          percentage: entry.contextUsage.usedPercent,
          estimated: false,
          rows: []
        }
      : null
    publishConversationInfo({
      sessionId,
      origin: 'terminal',
      agent: entry.agentType,
      model: entry.model ?? null,
      working: entry.state === 'working',
      contextUsage,
      tokens: null,
      costUsd: entry.costUsd ?? null,
      activitySteps: terminalActivitySteps(entry),
      compact: null
    })
    published.current = sessionId
  }, [paneKey, entry])

  useEffect(
    () => () => {
      if (published.current) {
        clearConversationInfo(published.current)
        published.current = null
      }
    },
    []
  )

  return null
}

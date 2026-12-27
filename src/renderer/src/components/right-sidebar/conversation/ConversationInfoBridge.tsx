import { useEffect } from 'react'
import type { NativeChatStructuredComposerTransport } from '../../native-chat/composer/submit/native-chat-structured-composer-transport'
import type { NativeChatContextUsageSummary } from '#shared/native-chat/native-chat-context-usage-summary'
import { estimateConversationCostUsd } from '#shared/agent-usage/pricing/conversation-cost'
import {
  clearConversationInfo,
  publishConversationInfo
} from '@/lib/native-chat/conversation-info-registry'

/** Publishes the visible chat's context, tokens and compact action to the right sidebar card. */
export function ConversationInfoBridge({
  transport,
  agent,
  working,
  contextUsage
}: {
  transport: NativeChatStructuredComposerTransport | undefined
  agent: string
  working: boolean
  contextUsage: NativeChatContextUsageSummary | null
}): null {
  useEffect(() => {
    if (!transport) {
      return
    }
    const tokens = transport.sessionUsageTotals ?? null
    const model = transport.sessionModel ?? null
    publishConversationInfo({
      sessionId: transport.sessionId,
      origin: 'native',
      agent,
      model,
      working,
      contextUsage,
      tokens,
      costUsd: estimateConversationCostUsd({ agent, model, totals: tokens }),
      activitySteps: transport.sessionActivitySteps ?? null,
      compact: () => transport.dispatchCommand('/compact')
    })
  }, [transport, agent, working, contextUsage])

  useEffect(() => {
    const sessionId = transport?.sessionId
    return () => {
      if (sessionId) {
        clearConversationInfo(sessionId)
      }
    }
  }, [transport?.sessionId])

  return null
}

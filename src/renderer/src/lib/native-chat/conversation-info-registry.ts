import { useSyncExternalStore } from 'react'
import type { NativeChatContextUsageSummary } from '#shared/native-chat/native-chat-context-usage-summary'
import type { ConversationTokenTotals } from '#shared/agent-usage/pricing/conversation-cost'
import type { ConversationActivityStep } from '#shared/agent-session/activity/conversation-activity-steps'

export type ConversationInfoSnapshot = {
  sessionId: string
  origin: 'native' | 'terminal'
  agent: string
  model: string | null
  working: boolean
  contextUsage: NativeChatContextUsageSummary | null
  tokens: ConversationTokenTotals | null
  costUsd: number | null
  activitySteps: readonly ConversationActivityStep[] | null
  compact: (() => Promise<unknown>) | null
  /** Opens the activity page filtered to this conversation's project when available. */
  openActivity?: () => void
}

let current: ConversationInfoSnapshot | null = null
const listeners = new Set<() => void>()

function sameSnapshot(a: ConversationInfoSnapshot, b: ConversationInfoSnapshot): boolean {
  return (
    a.sessionId === b.sessionId &&
    a.origin === b.origin &&
    a.agent === b.agent &&
    a.model === b.model &&
    a.working === b.working &&
    a.contextUsage === b.contextUsage &&
    a.tokens === b.tokens &&
    a.costUsd === b.costUsd &&
    a.activitySteps === b.activitySteps &&
    a.compact === b.compact &&
    a.openActivity === b.openActivity
  )
}

export function publishConversationInfo(next: ConversationInfoSnapshot): void {
  if (current && sameSnapshot(current, next)) {
    return
  }
  current = next
  listeners.forEach((listener) => listener())
}

/** Clears only the session that published it, so a closing pane cannot erase the next chat's card. */
export function clearConversationInfo(sessionId: string): void {
  if (current?.sessionId !== sessionId) {
    return
  }
  current = null
  listeners.forEach((listener) => listener())
}

export function getConversationInfo(): ConversationInfoSnapshot | null {
  return current
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useConversationInfo(): ConversationInfoSnapshot | null {
  return useSyncExternalStore(subscribe, getConversationInfo, getConversationInfo)
}

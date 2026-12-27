import type { AgentJournalRenderItem } from '../journal/agent-session-journal-types'
import { describeToolInput } from '../../native-chat/tools/native-chat-tool-summary'
import { isPlainRecord } from '../../validation/plain-record'

export type ConversationActivityCategory = 'command' | 'read' | 'edit' | 'search' | 'ask' | 'other'

export type ConversationActivityStep = {
  id: string
  category: ConversationActivityCategory
  /** Original tool name, never translated. */
  tool: string
  /** File, path or short summary shown beside the step. */
  subject: string
  /** Exact command when the tool ran one. */
  command?: string
  state: 'running' | 'done' | 'failed'
  at: number
}

export type ShellCommandKind =
  | 'tests'
  | 'install'
  | 'build'
  | 'lint'
  | 'typecheck'
  | 'dev'
  | 'gitStatus'
  | 'gitDiff'
  | 'gitLog'
  | 'listFiles'
  | 'readFile'
  | 'search'
  | 'deleteFiles'
  | 'other'

const MAX_ACTIVITY_STEPS = 60

function toolCommand(input: unknown): string | undefined {
  if (typeof input === 'string' || !isPlainRecord(input)) {
    return undefined
  }
  for (const key of ['command', 'cmd']) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return undefined
}

function toolCategory(name: string): ConversationActivityCategory {
  const lower = name.toLowerCase()
  if (
    /(^|[_-])(bash|shell|exec|command|terminal|powershell|cmd)([_-]|$)|exec_command|run_command/.test(
      lower
    )
  ) {
    return 'command'
  }
  if (
    /(^|[_-])(edit|write|patch|create|replace)([_-]|$)|apply_patch|write_file|edit_file/.test(lower)
  ) {
    return 'edit'
  }
  if (/(^|[_-])(read|view|open|cat)([_-]|$)|read_file|view_file|get_file/.test(lower)) {
    return 'read'
  }
  if (/(^|[_-])(grep|glob|search|find|list)([_-]|$)/.test(lower)) {
    return 'search'
  }
  if (/(^|[_-])(ask|question|approval|permission)([_-]|$)/.test(lower)) {
    return 'ask'
  }
  return 'other'
}

function stepState(state: string): ConversationActivityStep['state'] {
  return state === 'running' ? 'running' : state === 'failed' ? 'failed' : 'done'
}

/** Journal rows as a plain timeline for the Activity panel. */
export function conversationActivitySteps(
  items: readonly AgentJournalRenderItem[]
): ConversationActivityStep[] {
  const steps: ConversationActivityStep[] = []
  for (const item of items) {
    const { body } = item
    if (body.kind === 'tool-call') {
      const command = toolCommand(body.input)
      steps.push({
        id: item.itemId,
        category: toolCategory(body.name),
        tool: body.name,
        subject: describeToolInput(body.input) || body.name,
        ...(command ? { command } : {}),
        state: stepState(body.state),
        at: item.observedAt
      })
      continue
    }
    if (body.kind === 'approval' || body.kind === 'question') {
      const subject =
        body.kind === 'approval' ? body.title : (body.questions?.[0]?.question ?? body.question)
      const resolution = body.resolution.state
      steps.push({
        id: item.itemId,
        category: 'ask',
        tool: body.kind,
        subject,
        state:
          resolution === 'pending' ? 'running' : resolution === 'cancelled' ? 'failed' : 'done',
        at: item.observedAt
      })
    }
  }
  return steps.length > MAX_ACTIVITY_STEPS ? steps.slice(steps.length - MAX_ACTIVITY_STEPS) : steps
}

/** Maps the first word of a shell command to a friendly explanation key. */
export function classifyShellCommand(command: string): ShellCommandKind {
  const normalized = command
    .trim()
    .replace(/^[A-Z_]+=\S+\s+/, '')
    .toLowerCase()
  if (
    /^(pnpm|npm|yarn|bun)\s+(run\s+)?test\b|^vitest\b|^jest\b|^pytest\b|^cargo test\b|^go test\b/.test(
      normalized
    )
  ) {
    return 'tests'
  }
  if (
    /^(pnpm|npm|yarn|bun)\s+(install|i|add)\b|^pip install\b|^brew install\b|^cargo add\b/.test(
      normalized
    )
  ) {
    return 'install'
  }
  if (
    /^(pnpm|npm|yarn|bun)\s+(run\s+)?build\b|^cargo build\b|^go build\b|^make\b/.test(normalized)
  ) {
    return 'build'
  }
  if (/^(pnpm|npm|yarn|bun)\s+(run\s+)?lint\b|^oxlint\b|^eslint\b|^ruff\b/.test(normalized)) {
    return 'lint'
  }
  if (/^(pnpm|npm|yarn|bun)\s+(run\s+)?(typecheck|tc)\b|^tsc\b/.test(normalized)) {
    return 'typecheck'
  }
  if (/^(pnpm|npm|yarn|bun)\s+(run\s+)?dev\b|^vite\b|^next dev\b|^cargo run\b/.test(normalized)) {
    return 'dev'
  }
  if (/^git\s+status\b/.test(normalized)) {
    return 'gitStatus'
  }
  if (/^git\s+(diff|show)\b/.test(normalized)) {
    return 'gitDiff'
  }
  if (/^git\s+log\b/.test(normalized)) {
    return 'gitLog'
  }
  if (/^(ls|dir|tree|fd)\b/.test(normalized)) {
    return 'listFiles'
  }
  if (/^(cat|head|tail|less|sed -n)\b/.test(normalized)) {
    return 'readFile'
  }
  if (/^(rg|grep|find|fd)\b/.test(normalized)) {
    return 'search'
  }
  if (/^(rm|rmdir|del|trash)\b/.test(normalized)) {
    return 'deleteFiles'
  }
  return 'other'
}

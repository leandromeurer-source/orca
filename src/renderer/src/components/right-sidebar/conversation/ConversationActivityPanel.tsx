import { useMemo, useState } from 'react'
import {
  Activity,
  CircleHelp,
  FileText,
  PencilLine,
  Search,
  Terminal,
  Wrench,
  XCircle
} from 'lucide-react'
import { useTranslate, useIntlLocale } from '@/i18n/use-translate'
import { useConversationInfo } from '@/lib/native-chat/conversation-info-registry'
import {
  classifyShellCommand,
  type ConversationActivityStep,
  type ShellCommandKind
} from '#shared/agent-session/activity/conversation-activity-steps'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useNowSnapshot } from '@/lib/window-activity/use-now'
import { cn } from '@/lib/class-names'

type Filter = 'all' | 'running' | 'done' | 'attention'

function commandKindExplanation(
  kind: ShellCommandKind,
  t: ReturnType<typeof useTranslate>
): string {
  switch (kind) {
    case 'tests':
      return t(
        'rightSidebar.activity.commandKinds.tests',
        'Runs the tests: checks that the calculations still work after the change.'
      )
    case 'install':
      return t(
        'rightSidebar.activity.commandKinds.install',
        'Installs the pieces the project needs.'
      )
    case 'build':
      return t('rightSidebar.activity.commandKinds.build', 'Builds the project.')
    case 'lint':
      return t('rightSidebar.activity.commandKinds.lint', 'Checks the code style.')
    case 'typecheck':
      return t('rightSidebar.activity.commandKinds.typecheck', 'Checks the code types.')
    case 'dev':
      return t('rightSidebar.activity.commandKinds.dev', 'Starts the project in development mode.')
    case 'gitStatus':
      return t('rightSidebar.activity.commandKinds.gitStatus', 'Shows what changed in the project.')
    case 'gitDiff':
      return t('rightSidebar.activity.commandKinds.gitDiff', 'Shows the code differences.')
    case 'gitLog':
      return t('rightSidebar.activity.commandKinds.gitLog', 'Shows the project history.')
    case 'listFiles':
      return t('rightSidebar.activity.commandKinds.listFiles', 'Lists the files in a folder.')
    case 'readFile':
      return t('rightSidebar.activity.commandKinds.readFile', 'Reads a file.')
    case 'search':
      return t('rightSidebar.activity.commandKinds.search', 'Searches inside the project.')
    case 'deleteFiles':
      return t('rightSidebar.activity.commandKinds.deleteFiles', 'Deletes files.')
    case 'other':
      return t('rightSidebar.activity.commandKinds.other', 'Runs a terminal command.')
  }
}

function stepTone(step: ConversationActivityStep): 'blue' | 'green' | 'violet' | 'amber' | 'red' {
  if (step.state === 'failed') {
    return 'red'
  }
  if (step.category === 'ask') {
    return step.state === 'running' ? 'amber' : 'green'
  }
  if (step.state === 'running') {
    return 'violet'
  }
  if (step.category === 'edit' || step.category === 'command') {
    return 'green'
  }
  return 'blue'
}

const TONE_CLASS = {
  blue: 'border-[color-mix(in_srgb,var(--color-blue-400)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-blue-400)_12%,transparent)] text-[var(--color-blue-400)]',
  green: 'border-primary/35 bg-primary/10 text-primary',
  violet:
    'border-[color-mix(in_srgb,var(--color-violet-400)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-violet-400)_12%,transparent)] text-[var(--color-violet-400)]',
  amber:
    'border-[color-mix(in_srgb,var(--color-amber-500)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-amber-500)_12%,transparent)] text-[var(--color-amber-600)] dark:text-[var(--color-amber-400)]',
  red: 'border-destructive/35 bg-destructive/10 text-destructive'
} as const

function StepIcon({
  step,
  tone
}: {
  step: ConversationActivityStep
  tone: ReturnType<typeof stepTone>
}): React.JSX.Element {
  if (tone === 'red') {
    return <XCircle className="size-3.5" />
  }
  if (step.category === 'command') {
    return <Terminal className="size-3.5" />
  }
  if (step.category === 'read') {
    return <FileText className="size-3.5" />
  }
  if (step.category === 'edit') {
    return <PencilLine className="size-3.5" />
  }
  if (step.category === 'search') {
    return <Search className="size-3.5" />
  }
  if (step.category === 'ask') {
    return <CircleHelp className="size-3.5" />
  }
  if (step.category === 'turn') {
    return <Activity className="size-3.5" />
  }
  return <Wrench className="size-3.5" />
}

function stepTitle(step: ConversationActivityStep, t: ReturnType<typeof useTranslate>): string {
  if (step.state === 'failed') {
    return t('rightSidebar.activity.failed', 'Something failed')
  }
  if (step.category === 'ask') {
    return step.state === 'running'
      ? t('rightSidebar.activity.needsYou', 'Needs you')
      : t('rightSidebar.activity.answered', 'You answered')
  }
  if (step.state === 'running') {
    switch (step.category) {
      case 'command':
        return t('rightSidebar.activity.running.command', 'Running a command')
      case 'read':
        return t('rightSidebar.activity.running.read', 'Reading a file')
      case 'edit':
        return t('rightSidebar.activity.running.edit', 'Editing a file')
      case 'search':
        return t('rightSidebar.activity.running.search', 'Searching the project')
      case 'turn':
        return t('rightSidebar.activity.running.turn', 'Working on a request')
      case 'other':
        return t('rightSidebar.activity.running.other', 'Using a tool')
    }
  }
  switch (step.category) {
    case 'command':
      return t('rightSidebar.activity.done.command', 'Ran a command')
    case 'read':
      return t('rightSidebar.activity.done.read', 'Read a file')
    case 'edit':
      return t('rightSidebar.activity.done.edit', 'Changed a file')
    case 'search':
      return t('rightSidebar.activity.done.search', 'Searched the project')
    case 'turn':
      return t('rightSidebar.activity.done.turn', 'Worked on a request')
    case 'other':
      return t('rightSidebar.activity.done.other', 'Used a tool')
  }
}

function stepStateLabel(
  step: ConversationActivityStep,
  t: ReturnType<typeof useTranslate>
): string {
  if (step.state === 'failed') {
    return t('rightSidebar.activity.state.failed', 'Error')
  }
  if (step.state === 'running') {
    return step.category === 'ask'
      ? t('rightSidebar.activity.state.waiting', 'Waiting for you')
      : t('rightSidebar.activity.state.working', 'Working')
  }
  return t('rightSidebar.activity.state.done', 'Done')
}

export function ConversationActivityPanel(): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const info = useConversationInfo()
  const [filter, setFilter] = useState<Filter>('all')
  const now = useNowSnapshot(30000, (value) => value, true)
  const steps = useMemo(() => info?.activitySteps ?? [], [info?.activitySteps])
  const visible = useMemo(() => {
    if (filter === 'all') {
      return steps
    }
    if (filter === 'running') {
      return steps.filter((step) => step.state === 'running' && step.category !== 'ask')
    }
    if (filter === 'attention') {
      return steps.filter((step) => step.category === 'ask' && step.state === 'running')
    }
    return steps.filter((step) => step.state === 'done' || step.state === 'failed')
  }, [steps, filter])

  if (!info) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <span className="grid size-9 place-items-center rounded-lg border border-border bg-card text-muted-foreground">
          <Activity className="size-4" />
        </span>
        <div className="space-y-1">
          <p className="text-[13px] font-medium text-foreground">
            {t('rightSidebar.activity.emptyTitle', 'No conversation open')}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'rightSidebar.activity.emptyDescription',
              'Open a conversation to follow the commands and what is happening, in plain words.'
            )}
          </p>
        </div>
      </div>
    )
  }

  const counts = {
    all: steps.length,
    running: steps.filter((step) => step.state === 'running' && step.category !== 'ask').length,
    attention: steps.filter((step) => step.category === 'ask' && step.state === 'running').length,
    done: steps.filter((step) => step.state === 'done' || step.state === 'failed').length
  }
  const tabs: { id: Filter; label: string; count: number; dot?: string }[] = [
    { id: 'all', label: t('rightSidebar.activity.filters.all', 'All'), count: counts.all },
    {
      id: 'running',
      label: t('rightSidebar.activity.filters.running', 'Working'),
      count: counts.running,
      dot: 'bg-[var(--color-violet-400)]'
    },
    {
      id: 'attention',
      label: t('rightSidebar.activity.filters.attention', 'Needs you'),
      count: counts.attention,
      dot: 'bg-[var(--color-amber-500)]'
    },
    {
      id: 'done',
      label: t('rightSidebar.activity.filters.done', 'Done'),
      count: counts.done,
      dot: 'bg-primary'
    }
  ]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-2xs font-medium',
            info.working
              ? 'border-primary/35 bg-primary/10 text-primary'
              : 'border-border bg-muted text-muted-foreground'
          )}
        >
          <span
            className={cn(
              'size-1.5 rounded-full',
              info.working ? 'animate-pulse bg-primary' : 'bg-muted-foreground'
            )}
          />
          {info.working
            ? t('rightSidebar.activity.workingNow', 'Working now')
            : t('rightSidebar.activity.idleNow', 'Nothing running')}
        </span>
      </div>
      <div className="flex flex-wrap gap-1 border-b border-border px-2 py-1.5">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            aria-pressed={filter === tab.id}
            className={cn(
              'inline-flex items-center gap-1 rounded-md px-2 py-1 text-2xs font-medium transition-colors',
              filter === tab.id
                ? 'bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            )}
          >
            {tab.dot && <span className={cn('size-1.5 rounded-full', tab.dot)} />}
            {tab.label}
            <span className="font-normal tabular-nums opacity-70">{tab.count}</span>
          </button>
        ))}
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {visible.length === 0 ? (
          <p className="px-3 py-8 text-center text-xs leading-relaxed text-muted-foreground">
            {steps.length === 0
              ? t(
                  'rightSidebar.activity.noSteps',
                  'Steps and commands for this conversation appear here as it works.'
                )
              : t('rightSidebar.activity.noFilteredSteps', 'No steps in this filter.')}
          </p>
        ) : (
          <ol className="flex flex-col gap-1.5">
            {visible.map((step) => {
              const tone = stepTone(step)
              return (
                <li
                  key={step.id}
                  className="flex items-start gap-2 rounded-lg border border-transparent px-1.5 py-1.5 hover:border-border hover:bg-card"
                >
                  <span
                    className={cn(
                      'mt-0.5 grid size-6 shrink-0 place-items-center rounded-md border',
                      TONE_CLASS[tone]
                    )}
                  >
                    <StepIcon step={step} tone={tone} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-xs font-medium text-foreground">
                        {stepTitle(step, t)}
                      </span>
                      <span className="text-2xs text-muted-foreground">
                        {stepStateLabel(step, t)}
                      </span>
                      {step.at > 0 && (
                        <span className="ml-auto text-2xs text-muted-foreground">
                          {formatUiShortTimeAgo(step.at, locale, now)}
                        </span>
                      )}
                    </div>
                    {step.command ? (
                      <>
                        <code className="mt-1 block overflow-hidden text-ellipsis whitespace-nowrap rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-2xs text-foreground">
                          {step.command}
                        </code>
                        <p className="mt-1 text-2xs leading-relaxed text-muted-foreground">
                          {commandKindExplanation(classifyShellCommand(step.command), t)}
                        </p>
                      </>
                    ) : step.subject ? (
                      <p className="mt-0.5 break-words text-2xs leading-relaxed text-muted-foreground">
                        {step.subject}
                      </p>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ol>
        )}
      </div>
      <div className="border-t border-border px-3 py-2">
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-2xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-[var(--color-blue-400)]" />
            {t('rightSidebar.activity.legend.reading', 'reading')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-[var(--color-violet-400)]" />
            {t('rightSidebar.activity.legend.running', 'running')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-primary" />
            {t('rightSidebar.activity.legend.done', 'done')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-[var(--color-amber-500)]" />
            {t('rightSidebar.activity.legend.waiting', 'waits for you')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-destructive" />
            {t('rightSidebar.activity.legend.failed', 'error')}
          </span>
        </div>
      </div>
    </div>
  )
}

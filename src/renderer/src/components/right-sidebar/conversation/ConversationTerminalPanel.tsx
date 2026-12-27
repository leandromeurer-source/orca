import { useMemo } from 'react'
import { Terminal } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useConversationInfo } from '@/lib/native-chat/conversation-info-registry'
import {
  classifyShellCommand,
  type ConversationActivityStep
} from '#shared/agent-session/activity/conversation-activity-steps'
import { cn } from '@/lib/class-names'

function commandExplanation(command: string, t: ReturnType<typeof useTranslate>): string {
  switch (classifyShellCommand(command)) {
    case 'tests':
      return t('rightSidebar.terminal.kinds.tests', 'Runs the project tests')
    case 'install':
      return t('rightSidebar.terminal.kinds.install', 'Installs dependencies')
    case 'build':
      return t('rightSidebar.terminal.kinds.build', 'Builds the project')
    case 'lint':
      return t('rightSidebar.terminal.kinds.lint', 'Checks the code style')
    case 'typecheck':
      return t('rightSidebar.terminal.kinds.typecheck', 'Checks the code types')
    case 'dev':
      return t('rightSidebar.terminal.kinds.dev', 'Starts development mode')
    case 'gitStatus':
      return t('rightSidebar.terminal.kinds.gitStatus', 'Shows what changed in the project')
    case 'gitDiff':
      return t('rightSidebar.terminal.kinds.gitDiff', 'Shows the code differences')
    case 'gitLog':
      return t('rightSidebar.terminal.kinds.gitLog', 'Shows the project history')
    case 'listFiles':
      return t('rightSidebar.terminal.kinds.listFiles', 'Lists files in a folder')
    case 'readFile':
      return t('rightSidebar.terminal.kinds.readFile', 'Reads a file')
    case 'search':
      return t('rightSidebar.terminal.kinds.search', 'Searches inside the project')
    case 'deleteFiles':
      return t('rightSidebar.terminal.kinds.deleteFiles', 'Deletes files')
    case 'other':
      return t('rightSidebar.terminal.kinds.other', 'Runs a terminal command')
  }
}

function commandLineColor(step: ConversationActivityStep): string {
  if (step.state === 'failed') {
    return 'text-destructive'
  }
  if (step.state === 'running') {
    return 'text-[var(--color-violet-400)]'
  }
  return 'text-primary'
}

export function ConversationTerminalPanel(): React.JSX.Element {
  const t = useTranslate()
  const info = useConversationInfo()
  const commands = useMemo(
    () => (info?.activitySteps ?? []).filter((step) => step.command),
    [info?.activitySteps]
  )
  const now = useMemo(() => {
    const running = commands.filter((step) => step.state === 'running')
    return running.at(-1) ?? null
  }, [commands])
  const activeStep = useMemo(
    () => (info?.activitySteps ?? []).findLast((step) => step.state === 'running') ?? null,
    [info?.activitySteps]
  )

  if (!info) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <span className="grid size-9 place-items-center rounded-lg border border-border bg-card text-muted-foreground">
          <Terminal className="size-4" />
        </span>
        <div className="space-y-1">
          <p className="text-[13px] font-medium text-foreground">
            {t('rightSidebar.terminal.emptyTitle', 'No conversation open')}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'rightSidebar.terminal.emptyDescription',
              'Open a conversation to see the commands it ran, explained in plain words.'
            )}
          </p>
        </div>
      </div>
    )
  }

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
            ? t('rightSidebar.terminal.working', 'Working')
            : t('rightSidebar.terminal.idle', 'Nothing running')}
        </span>
      </div>
      <div className="flex items-center gap-2 border-b border-border bg-primary/5 px-3 py-2 text-xs">
        <span
          className={cn(
            'size-2 shrink-0 rounded-full',
            now ? 'animate-pulse bg-primary' : 'bg-muted-foreground/50'
          )}
        />
        <p className="min-w-0 leading-snug text-foreground">
          <span className="font-semibold">
            {now
              ? t('rightSidebar.terminal.agora', 'Now:')
              : t('rightSidebar.terminal.agoraIdle', 'Now:')}
          </span>{' '}
          <span className="text-muted-foreground">
            {now
              ? commandExplanation(now.command ?? '', t)
              : activeStep
                ? t('rightSidebar.terminal.toolNow', 'working in the project with {{tool}}', {
                    tool: activeStep.tool
                  })
                : info.working
                  ? t('rightSidebar.terminal.thinking', 'it is thinking about the next step')
                  : t('rightSidebar.terminal.allDone', 'nothing running right now')}
          </span>
        </p>
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto bg-card px-2 py-2">
        {commands.length === 0 ? (
          <p className="px-2 py-8 text-center text-xs leading-relaxed text-muted-foreground">
            {t(
              'rightSidebar.terminal.noCommands',
              'No command has run in this conversation yet. When one runs, it appears here with the explanation beside it.'
            )}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {commands.toReversed().map((step) => (
              <li
                key={step.id}
                className="grid gap-1 rounded-md border border-transparent px-1.5 py-1.5 hover:border-border hover:bg-background/40"
              >
                <code className="min-w-0 break-all font-mono text-2xs leading-relaxed">
                  <span className="text-muted-foreground">
                    {t('rightSidebar.terminal.prompt', 'you ›')}{' '}
                  </span>
                  <span className={commandLineColor(step)}>{step.command}</span>
                </code>
                <p className="text-2xs leading-relaxed text-muted-foreground">
                  {step.state === 'failed'
                    ? t(
                        'rightSidebar.terminal.failedNote',
                        'It failed. Check the reason in the terminal.'
                      )
                    : commandExplanation(step.command ?? '', t)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-border px-3 py-2 text-2xs text-muted-foreground">
        <span>
          {t('rightSidebar.terminal.legendCommand', 'Gray and sand: the original command')}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="size-1.5 rounded-full bg-primary" />
          {t('rightSidebar.terminal.legendOk', 'worked')}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="size-1.5 rounded-full bg-destructive" />
          {t('rightSidebar.terminal.legendError', 'failed')}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="size-1.5 rounded-full bg-[var(--color-violet-400)]" />
          {t('rightSidebar.terminal.legendRunning', 'running now')}
        </span>
      </div>
    </div>
  )
}

import { useCallback, useMemo, useState } from 'react'
import { Coffee, Minimize2, MessagesSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import {
  useConversationInfo,
  type ConversationInfoSnapshot
} from '@/lib/native-chat/conversation-info-registry'
import {
  totalConversationTokens,
  type ConversationTokenTotals
} from '#shared/agent-usage/pricing/conversation-cost'
import { formatContextTokenCount } from '#shared/native-chat/native-chat-context-usage-summary'
import {
  computerAwakeSettingsForMode,
  normalizeComputerAwakeMode
} from '#shared/app-lifecycle/computer-awake-mode'
import { useOrcaTeamFeatureBlocked } from '@/lib/orca-team-policy'
import { ORCA_CLOUD_TEAM_POLICY_FLAGS } from '#shared/orca-profiles/orca-cloud-team-policy'

type Translate = ReturnType<typeof useTranslate>

function commandRefusal(value: unknown): { error?: unknown } | null {
  if (typeof value !== 'object' || value === null || !('accepted' in value)) {
    return null
  }
  if (value.accepted !== false) {
    return null
  }
  return 'error' in value ? { error: value.error } : {}
}

function compactNumber(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      notation: 'compact',
      maximumFractionDigits: 1
    }).format(value)
  } catch {
    return formatContextTokenCount(value)
  }
}

function usdEstimate(value: number | null, locale: string): string {
  if (value === null) {
    return '—'
  }
  if (value > 0 && value < 0.005) {
    return locale.startsWith('pt') ? '< US$ 0,01' : '< $0.01'
  }
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value)
  } catch {
    return `US$ ${value.toFixed(2)}`
  }
}

function tokenTotalsSum(totals: ConversationTokenTotals | null): number | null {
  return totals ? totalConversationTokens(totals) : null
}

async function requestCompact(
  compact: () => Promise<unknown>,
  t: Translate
): Promise<string | null> {
  try {
    const refusal = commandRefusal(await compact())
    if (!refusal) {
      return null
    }
    return typeof refusal.error === 'string' && refusal.error
      ? refusal.error
      : t('rightSidebar.conversation.compactRefused', 'Could not compact right now.')
  } catch (error) {
    return error instanceof Error && error.message
      ? error.message
      : t('rightSidebar.conversation.compactFailed', 'Could not compact the conversation.')
  }
}

function EmptyConversation({ t }: { t: Translate }): React.JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="grid size-9 place-items-center rounded-lg border border-border bg-card text-muted-foreground">
        <MessagesSquare className="size-4" />
      </span>
      <div className="space-y-1">
        <p className="text-[13px] font-medium text-foreground">
          {t('rightSidebar.conversation.emptyTitle', 'No conversation open')}
        </p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t(
            'rightSidebar.conversation.emptyDescription',
            'Open a conversation to see its context, cost and the keep awake switch.'
          )}
        </p>
      </div>
    </div>
  )
}

function ContextSection({
  info,
  t,
  locale
}: {
  info: ConversationInfoSnapshot
  t: Translate
  locale: string
}): React.JSX.Element {
  const [compacting, setCompacting] = useState(false)
  const [compactError, setCompactError] = useState<string | null>(null)
  const isTerminal = info.origin === 'terminal'
  const context = info.contextUsage
  const percentage = context ? Math.max(0, Math.min(100, Math.round(context.percentage))) : 0
  const caption = useMemo(() => {
    if (!context) {
      return isTerminal
        ? t(
            'rightSidebar.conversation.contextUnavailable',
            'The terminal did not report the context of this conversation.'
          )
        : null
    }
    if (context.usedTokens === null || context.windowTokens === null) {
      return t(
        'rightSidebar.conversation.contextPercentageOnly',
        'This conversation is using {{percentage}}% of the window.',
        { percentage }
      )
    }
    return t('rightSidebar.conversation.contextUsed', '{{used}} of {{window}} used', {
      used: compactNumber(context.usedTokens, locale),
      window: compactNumber(context.windowTokens, locale)
    })
  }, [context, isTerminal, locale, percentage, t])

  const handleCompact = useCallback(async () => {
    if (!info.compact || compacting) {
      return
    }
    setCompacting(true)
    setCompactError(null)
    setCompactError(await requestCompact(info.compact, t))
    setCompacting(false)
  }, [info, compacting, t])

  return (
    <section className="rounded-lg border border-border bg-card p-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold text-foreground">
          {t('rightSidebar.conversation.contextTitle', 'Context')}
        </h3>
        <span className="text-xs font-semibold tabular-nums text-primary">
          {context ? `${percentage}%` : '—'}
        </span>
      </div>
      <div
        className="mb-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={context ? percentage : undefined}
        aria-label={t('rightSidebar.conversation.contextTitle', 'Context')}
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-300"
          style={{ width: `${context ? percentage : 0}%` }}
        />
      </div>
      <p className="text-2xs text-muted-foreground">
        {caption ??
          t('rightSidebar.conversation.contextPending', 'Context appears after the first reply.')}
        {context?.estimated ? ` · ${t('rightSidebar.conversation.estimated', 'estimate')}` : ''}
      </p>
      {!isTerminal && (
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-2.5 w-full"
            disabled={!info.compact || compacting}
            onClick={() => void handleCompact()}
          >
            <Minimize2 className="size-3.5" />
            {compacting
              ? t('rightSidebar.conversation.compacting', 'Compacting…')
              : t('rightSidebar.conversation.compact', 'Compact conversation')}
          </Button>
          <p className="mt-1.5 text-2xs leading-relaxed text-muted-foreground">
            {t(
              'rightSidebar.conversation.compactHelp',
              'Summarizes the conversation and frees space. The history stays here.'
            )}
          </p>
        </>
      )}
      {isTerminal && (
        <p className="mt-1.5 text-2xs leading-relaxed text-muted-foreground">
          {t(
            'rightSidebar.conversation.terminalCompactHelp',
            'To compact this conversation, type /compact in the terminal.'
          )}
        </p>
      )}
      {compactError && (
        <p role="alert" className="mt-2 text-2xs leading-relaxed text-destructive">
          {compactError}
        </p>
      )}
    </section>
  )
}

function CostSection({
  info,
  t,
  locale
}: {
  info: ConversationInfoSnapshot
  t: Translate
  locale: string
}): React.JSX.Element {
  const isTerminal = info.origin === 'terminal'
  const tokensUsed = tokenTotalsSum(info.tokens)
  return (
    <section className="rounded-lg border border-border bg-card p-3">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold text-foreground">
          {t('rightSidebar.conversation.costTitle', 'Cost of this conversation')}
        </h3>
        <span className="text-2xs text-muted-foreground">
          {isTerminal
            ? t('rightSidebar.conversation.costReportedLabel', 'from terminal')
            : t('rightSidebar.conversation.estimateLabel', 'estimate')}
        </span>
      </div>
      <div className="text-xl font-semibold leading-tight tracking-tight tabular-nums text-foreground">
        {usdEstimate(info.costUsd, locale)}
      </div>
      <p className="mt-1 text-2xs leading-relaxed text-muted-foreground">
        {info.costUsd !== null
          ? isTerminal
            ? t(
                'rightSidebar.conversation.costReported',
                'Reported by the terminal · cumulative for this session'
              )
            : t(
                'rightSidebar.conversation.costDetail',
                '{{tokens}} tokens used · sum of loaded turns',
                { tokens: tokensUsed === null ? '—' : compactNumber(tokensUsed, locale) }
              )
          : tokensUsed !== null
            ? t(
                'rightSidebar.conversation.costUnpriced',
                'No price for this model · {{tokens}} tokens used',
                { tokens: compactNumber(tokensUsed, locale) }
              )
            : isTerminal
              ? t(
                  'rightSidebar.conversation.costUnavailable',
                  'The terminal did not report the cost of this conversation.'
                )
              : t('rightSidebar.conversation.costPending', 'Appears after the first turns.')}
      </p>
    </section>
  )
}

function KeepAwakeSection({ t }: { t: Translate }): React.JSX.Element {
  const settings = useAppStoreKey('settings')
  const updateSettings = appStoreActions.updateSettings
  const blocked = useOrcaTeamFeatureBlocked(ORCA_CLOUD_TEAM_POLICY_FLAGS.keepAwake)
  const awakeMode = blocked
    ? 'off'
    : normalizeComputerAwakeMode(
        settings?.computerAwakeMode,
        settings?.keepComputerAwakeWhileAgentsRun
      )
  const handleKeepAwake = useCallback(
    (next: boolean) => {
      if (blocked) {
        return
      }
      void updateSettings(computerAwakeSettingsForMode(next ? 'on' : 'off'))
    },
    [blocked, updateSettings]
  )
  return (
    <section className="rounded-lg border border-border bg-card p-3">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <Coffee className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <label
            htmlFor="onca-conversation-keep-awake"
            className="text-xs font-semibold text-foreground"
          >
            {t('rightSidebar.conversation.keepAwakeTitle', 'Keep awake')}
          </label>
          <p className="mt-0.5 text-2xs leading-relaxed text-muted-foreground">
            {blocked
              ? t('rightSidebar.conversation.keepAwakeBlocked', 'Turned off by your team policy.')
              : t(
                  'rightSidebar.conversation.keepAwakeHelp',
                  'Stops the computer from sleeping while it works.'
                )}
          </p>
        </div>
        <Switch
          id="onca-conversation-keep-awake"
          size="compact"
          checked={awakeMode === 'on'}
          disabled={blocked}
          aria-label={t('rightSidebar.conversation.keepAwakeTitle', 'Keep awake')}
          onCheckedChange={handleKeepAwake}
        />
      </div>
    </section>
  )
}

export function ConversationSidebarPanel(): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const info = useConversationInfo()
  if (!info) {
    return <EmptyConversation t={t} />
  }
  return (
    <div className="scrollbar-sleek h-full overflow-y-auto p-3">
      <div className="flex flex-col gap-2.5">
        <ContextSection info={info} t={t} locale={locale} />
        <CostSection info={info} t={t} locale={locale} />
        <KeepAwakeSection t={t} />
        <p className="px-1 text-2xs leading-relaxed text-muted-foreground">
          {t(
            'rightSidebar.conversation.footerNote',
            'These numbers belong to this conversation. Compacting does not erase the history.'
          )}
        </p>
      </div>
    </div>
  )
}

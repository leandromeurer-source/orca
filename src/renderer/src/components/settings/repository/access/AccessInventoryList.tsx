import { Badge } from '@/components/ui/badge'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  AccessAttention,
  AccessItemView,
  AccessListResult
} from '../../../../../../shared/access/access-item'
import { SettingsGroup, SettingsGroupScrollRows } from '../../section-layout/SettingsGroup'

function attentionLabel(attention: AccessAttention, t: Translate): string {
  switch (attention) {
    case 'expired':
      return t('settings.accessInventory.expired', 'Expired')
    case 'expiring':
      return t('settings.accessInventory.expiring', 'Expires soon')
    case 'review_overdue':
      return t('settings.accessInventory.reviewOverdue', 'Review overdue')
    case 'review_due':
      return t('settings.accessInventory.reviewDue', 'Review soon')
    case 'no_review':
      return t('settings.accessInventory.noReview', 'No review date')
  }
}

// A calendar date, not an instant: formatted in UTC so no time zone moves it a day.
function formatDay(day: string | null, locale: string): string {
  return day === null
    ? '—'
    : new Intl.DateTimeFormat(locale, {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        timeZone: 'UTC'
      }).format(new Date(`${day}T00:00:00Z`))
}

function AccessRow({ item }: { item: AccessItemView }): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const revoked = item.status === 'revoked'
  return (
    <div data-settings-row="" className="space-y-1 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`min-w-0 truncate text-sm font-semibold ${revoked ? 'text-muted-foreground line-through' : ''}`}
          title={item.alias}
        >
          {item.alias}
        </span>
        <Badge variant="compactOutline">{item.kind}</Badge>
        <Badge variant="compactMuted">{item.accessLevel}</Badge>
        {revoked ? (
          <Badge variant="compactMuted">{t('settings.accessInventory.revoked', 'Revoked')}</Badge>
        ) : null}
        {item.attention.map((attention) => (
          <Badge key={attention} variant="compactWarning">
            {attentionLabel(attention, t)}
          </Badge>
        ))}
      </div>
      <p className="text-xs break-words text-muted-foreground">{item.purpose}</p>
      <p className="text-xs text-muted-foreground">
        {t(
          'settings.accessInventory.details',
          'Owner: {{owner}} · Expires: {{expires}} · Review: {{review}}',
          {
            owner: item.owner,
            expires: formatDay(item.expiresOn, locale),
            review: formatDay(item.reviewOn, locale)
          }
        )}
      </p>
    </div>
  )
}

/** Read only: the host decides what is expired, due or missing. */
export function AccessInventoryList({ result }: { result: AccessListResult }): React.JSX.Element {
  const t = useTranslate()
  const title = t('settings.accessInventory.title', 'Access inventory')
  const rowCount = result.items.length + result.undeclared.length
  return (
    <SettingsGroup
      title={title}
      description={t(
        'settings.accessInventory.description',
        'Names and metadata only, never values. This list neither grants nor blocks access. Edit it with orca access.'
      )}
    >
      {rowCount === 0 && result.unchecked.length === 0 ? (
        <p data-settings-row="" className="py-3 text-sm text-muted-foreground">
          {t('settings.accessInventory.empty', 'No access recorded for this project.')}
        </p>
      ) : null}
      <SettingsGroupScrollRows rowCount={rowCount} label={title}>
        {result.items.map((item) => (
          <AccessRow key={item.id} item={item} />
        ))}
        {result.undeclared.map(({ name }) => (
          <div key={name} data-settings-row="" className="flex flex-wrap items-center gap-2 py-3">
            <span className="min-w-0 truncate text-sm font-semibold" title={name}>
              {name}
            </span>
            <Badge variant="compactWarning">
              {t('settings.accessInventory.undeclared', 'Not in the inventory')}
            </Badge>
            <span className="text-xs text-muted-foreground">
              {t('settings.accessInventory.declaredIn', 'Declared in orca.yaml')}
            </span>
          </div>
        ))}
      </SettingsGroupScrollRows>
      {result.unchecked.map(({ projectPath }) => (
        <p key={projectPath} data-settings-row="" className="py-3 text-xs text-muted-foreground">
          {t(
            'settings.accessInventory.unchecked',
            'Secret names declared in orca.yaml could not be checked.'
          )}
        </p>
      ))}
    </SettingsGroup>
  )
}

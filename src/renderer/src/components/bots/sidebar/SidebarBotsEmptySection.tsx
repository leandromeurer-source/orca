import React from 'react'
import { SidebarSectionHeader } from '@/components/sidebar/SidebarSectionHeader'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useKnownNoBot } from '@/lib/bot-known-no-bot'
import { BotSidebarNewMenu } from './BotSidebarNewMenu'
import { SidebarBotsEmptyState } from './SidebarBotsEmptyState'

const noop = (): void => {}

/**
 * The unfolded Bots section with nothing listed, in SidebarBotsSectionContent's exact markup for that
 * case, without the list, search, drag and preview machinery a listed bot needs.
 */
export function SidebarBotsEmptySection({
  standalone,
  embedded = false,
  reorderable,
  newMenuOpen,
  onNewMenuOpenChange,
  onToggleFold,
  onNewBot,
  onNewFolder,
  onImport,
  onIntent
}: {
  standalone?: boolean
  embedded?: boolean
  reorderable: boolean
  newMenuOpen: boolean
  onNewMenuOpenChange: (open: boolean) => void
  onToggleFold: () => void
  onNewFolder?: () => void
  onNewBot: () => void
  onImport: () => void
  /** Hover or focus: load the full section before a fold or a first bot needs it. */
  onIntent: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const knownNoBot = useKnownNoBot(true)
  const openNewBot = (): void => {
    onNewMenuOpenChange(false)
    onNewBot()
  }
  const openImport = (): void => {
    onNewMenuOpenChange(false)
    onImport()
  }
  const collapseLabel = t('bots.section.collapse', 'Collapse Bots')
  return (
    <div
      className={cn(
        'flex min-h-0 flex-col',
        embedded && 'flex-1',
        '[[role=status]+&]:contents [&>[data-sidebar-section-header]]:order-first'
      )}
      onPointerEnter={onIntent}
      onFocus={onIntent}
    >
      <SidebarSectionHeader
        customizeSection={embedded ? undefined : 'bots'}
        title={t('bots.section.title', 'Bots')}
        sectionId="bots"
        reorderable={!embedded && reorderable}
        flushTop={embedded}
        hideTitle={embedded}
        fold={
          standalone
            ? undefined
            : {
                collapsed: false,
                label: t(
                  'bots.section.summary',
                  '{{action}}, {{total}} bots, {{attention}} need you, {{unread}} unread, {{working}} working',
                  { action: collapseLabel, total: 0, attention: 0, unread: 0, working: 0 }
                ),
                tooltip: collapseLabel,
                onToggle: onToggleFold
              }
        }
        actions={
          // A group needs two bots, so its menu row stays disabled here.
          <BotSidebarNewMenu
            open={newMenuOpen}
            onOpenChange={onNewMenuOpenChange}
            canCreateGroup={false}
            onNewBot={openNewBot}
            onNewFolder={onNewFolder}
            onImport={openImport}
            onNewGroup={noop}
          />
        }
      />
      <div className={cn('flex min-h-0 flex-col', embedded && 'flex-1')}>
        <div
          className={cn('flex min-h-0 flex-col', embedded && 'flex-1')}
          data-bot-sidebar-list-slot=""
        >
          <div
            data-bot-sidebar-list=""
            className={cn(
              'bot-sidebar-scrollbar relative flex min-h-0 flex-col overflow-y-auto overscroll-y-contain [overflow-anchor:none]',
              embedded && 'flex-1'
            )}
          >
            {knownNoBot ? <SidebarBotsEmptyState onNewBot={openNewBot} /> : null}
          </div>
        </div>
      </div>
    </div>
  )
}

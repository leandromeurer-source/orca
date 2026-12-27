import { useMemo, useState } from 'react'
import { RotateCcw, Search, Trash2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useNowSnapshot } from '@/lib/window-activity/use-now'
import type { SidebarThread } from './thread-history'

export function ArchivedThreadsDialog({
  open,
  onOpenChange,
  threads,
  deleting,
  onReopen,
  onDelete
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  threads: readonly SidebarThread[]
  deleting: string | null
  onReopen: (thread: SidebarThread) => void
  onDelete: (thread: SidebarThread) => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [query, setQuery] = useState('')
  const now = useNowSnapshot(30000, (value) => value, open)
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(locale)
    return threads
      .filter((thread) => {
        if (!needle) {
          return true
        }
        const where = [
          thread.repo?.displayName,
          thread.worktree.displayName,
          thread.worktree.branch
        ]
          .filter(Boolean)
          .join(' ')
          .toLocaleLowerCase(locale)
        return thread.paneTitle.toLocaleLowerCase(locale).includes(needle) || where.includes(needle)
      })
      .sort((a, b) => b.latestTimestamp - a.latestTimestamp)
  }, [threads, query, locale])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t('threads.archivedTitle', 'Archived conversations')} · {threads.length}
          </DialogTitle>
          <DialogDescription>
            {t(
              'threads.archivedDescription',
              'Archiving only removes the conversation from the list. Reopening puts it back; nothing is deleted.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <Input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('threads.archivedSearch', 'Search archived conversations')}
              aria-label={t('threads.archivedSearch', 'Search archived conversations')}
            />
          </div>
        </div>
        <div className="scrollbar-sleek -mx-1 max-h-[min(52vh,26rem)] overflow-y-auto px-1">
          {visible.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {threads.length === 0
                ? t('threads.archivedEmpty', 'No archived conversations')
                : t('threads.archivedNoMatch', 'No conversations found')}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {visible.map((thread) => {
                const place = [
                  thread.repo?.displayName,
                  thread.worktree.displayName?.trim() || thread.worktree.branch?.trim()
                ]
                  .filter(Boolean)
                  .join(' › ')
                return (
                  <li key={thread.paneKey} className="flex items-start gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-foreground">
                        {thread.paneTitle.trim() || t('threads.untitled', 'New conversation')}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">
                        {[
                          place,
                          thread.latestTimestamp > 0
                            ? formatUiShortTimeAgo(thread.latestTimestamp, locale, now)
                            : ''
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => onReopen(thread)}
                      >
                        <RotateCcw className="size-3" />
                        {t('threads.reopen', 'Reopen conversation')}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost-muted-destructive"
                        size="icon-xs"
                        disabled={deleting !== null}
                        aria-label={t('threads.delete', 'Delete conversation')}
                        onClick={() => onDelete(thread)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        <div className="flex items-center justify-end">
          <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {t('common.close', 'Close')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

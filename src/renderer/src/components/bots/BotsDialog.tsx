import React from 'react'
import { DndContext } from '@dnd-kit/core'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { LoadingMarker, SidebarLoadingBoundary } from '@/components/sidebar/SidebarLoadingStatus'
import { MainSidebarBotsSection } from '@/components/sidebar/sidebar-lazy-sections'
import { useBots } from '@/lib/bot-catalog'
import { useTranslate } from '@/i18n/use-translate'

/** The Bots list on its own screen, apart from the conversation sidebar. */
export function BotsDialog({
  open,
  onOpenChange,
  onOpenBot
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenBot: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useBots()
  const openBot = (): void => {
    onOpenChange(false)
    onOpenBot()
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(72vh,44rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle>
            {t('bots.section.title', 'Bots')}
            <span className="ml-1.5 text-sm font-normal text-muted-foreground tabular-nums">
              {bots.length}
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'bots.screen.description',
              'Open a bot to chat, or create a new one. Bots stay here, apart from conversations.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col pb-2">
          <DndContext>
            <SidebarLoadingBoundary section="bots">
              <MainSidebarBotsSection.WithFallback
                recoveryEnabled={open}
                sidebarOpen={open}
                fallback={<LoadingMarker active={open} />}
                onOpenBot={openBot}
                reorderable={false}
                standalone
                embedded
              />
            </SidebarLoadingBoundary>
          </DndContext>
        </div>
      </DialogContent>
    </Dialog>
  )
}

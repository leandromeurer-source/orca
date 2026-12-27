import { useThreadOrder } from './use-thread-order'
import { useRef, useState, type ReactNode, type Ref } from 'react'
import { useComposedRefs } from 'radix-ui/internal'
import { VirtualizedList } from '@/components/ui/virtualized-list'
import { DoneHeader } from './ThreadCard'
import type { SidebarThread } from './thread-history'

const DONE_HEADER_HEIGHT_PX = 36 // h-7 plus pt-2
const threadKey = (thread: SidebarThread | string) =>
  typeof thread === 'string' ? thread : thread.paneKey

export function ThreadList({
  threads,
  doneThreads,
  closed,
  selectedKey,
  renderRow,
  listRef,
  onOpenArchive,
  emptyHint
}: {
  threads: readonly SidebarThread[]
  doneThreads: readonly SidebarThread[]
  closed?: { threads: readonly SidebarThread[]; doneThreads: readonly SidebarThread[] }
  selectedKey?: string
  renderRow: (thread: SidebarThread) => ReactNode
  listRef?: Ref<HTMLDivElement>
  onOpenArchive: () => void
  emptyHint?: ReactNode
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const ref = useComposedRefs(setScroller, listRef)
  const active = useRef<HTMLDivElement>(null)
  const count = doneThreads.length + (closed?.doneThreads.length ?? 0)
  const openOrder = useThreadOrder(threads, closed?.threads)

  const list = ({ rows, current }: ReturnType<typeof useThreadOrder>) => (
    <VirtualizedList
      rows={rows}
      getRowKey={threadKey}
      activeRowKey={selectedKey}
      revealActiveRowOnKeyChangeOnly
      scrollElement={scroller}
      scrollPaddingStart={0}
      scrollPaddingEnd={DONE_HEADER_HEIGHT_PX}
      estimateRowHeightPx={50}
      renderRow={(row) => {
        const thread = typeof row === 'string' ? current.get(row) : row
        return thread ? renderRow(thread) : null
      }}
    />
  )
  return (
    <div ref={ref} className="worktree-sidebar-scrollbar min-h-0 scroll-py-9 overflow-y-auto pl-1">
      <div ref={active}>{list(openOrder)}</div>
      {threads.length === 0 && emptyHint ? (
        <p className="px-2.5 py-2 text-2xs leading-relaxed text-muted-foreground">{emptyHint}</p>
      ) : null}
      <div className="sticky top-0 bottom-0 z-10 bg-linear-to-b from-transparent to-worktree-sidebar to-[0.5rem] pt-2">
        <DoneHeader count={count} onOpen={onOpenArchive} />
      </div>
    </div>
  )
}

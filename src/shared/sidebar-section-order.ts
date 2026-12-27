export type SidebarSection = 'bots' | 'projects' | 'threads'

type SavedOrder = { sidebarProjectsFirst: boolean; sidebarThreadsPosition: number }

const THREADS_LAST = 2

/** How many sections sit above Threads; anything unusable keeps it last. */
/** New profiles start with conversations on top; an older explicit position still wins. */
export function normalizeSidebarThreadsPosition(value: unknown): number {
  if (value === 0 || value === 1) {
    return value
  }
  return value === undefined ? 0 : THREADS_LAST
}

export function sidebarSectionOrder(saved: SavedOrder): SidebarSection[] {
  const order: SidebarSection[] = saved.sidebarProjectsFirst
    ? ['projects', 'bots']
    : ['bots', 'projects']
  order.splice(normalizeSidebarThreadsPosition(saved.sidebarThreadsPosition), 0, 'threads')
  return order
}

export function swapSidebarSections(
  saved: SavedOrder,
  a: SidebarSection,
  b: SidebarSection
): SavedOrder {
  const order = sidebarSectionOrder(saved).map((section) =>
    section === a ? b : section === b ? a : section
  )
  return {
    sidebarProjectsFirst: order.indexOf('projects') < order.indexOf('bots'),
    sidebarThreadsPosition: order.indexOf('threads')
  }
}

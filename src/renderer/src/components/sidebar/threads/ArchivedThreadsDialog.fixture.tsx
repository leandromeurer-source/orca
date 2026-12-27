// oxlint-disable typescript/consistent-type-assertions -- SAFETY: minimal journal/fixture rows are read by the typed helper under test
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { ArchivedThreadsDialog } from './ArchivedThreadsDialog'
import type { SidebarThread } from './thread-history'

const base = {
  agentType: 'claude',
  paneKey: 'pane-1',
  paneTitle: 'Orçamento de setembro',
  latestTimestamp: Date.now() - 86400000,
  repo: { displayName: 'Meu Radar' },
  worktree: { displayName: 'Preço do milho', branch: 'preco-milho' },
  tab: { id: 'tab-1' },
  events: [],
  unread: false
}

const threads = [
  base,
  {
    ...base,
    paneKey: 'pane-2',
    paneTitle: 'Ideia de anúncio para a loja',
    repo: null,
    worktree: { displayName: 'Avulsas', branch: '' },
    latestTimestamp: Date.now() - 3 * 86400000
  },
  {
    ...base,
    paneKey: 'pane-3',
    paneTitle: 'Corrigir relatório antigo',
    repo: { displayName: 'Meu Legado' },
    latestTimestamp: Date.now() - 7 * 86400000
  }
] as unknown as SidebarThread[]

export const filled = defineFixture({
  width: 720,
  render: () => (
    <ArchivedThreadsDialog
      open
      onOpenChange={() => {}}
      threads={threads}
      deleting={null}
      onReopen={() => {}}
      onDelete={() => {}}
    />
  )
})

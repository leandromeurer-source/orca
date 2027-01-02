import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { AccessListResult } from '#shared/access/access-item'
import { getRepoExecutionHostId } from '#shared/execution-host/execution-host'
import type { Repo } from '#shared/repository/repo-types'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { AccessInventoryList } from './AccessInventoryList'

type Read =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; result: AccessListResult }

export function RepositoryAccessSection({ repo }: { repo: Repo }): React.JSX.Element {
  const t = useTranslate()
  const hostId = getRepoExecutionHostId(repo)
  const [read, setRead] = useState<Read>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((current) => current + 1), [])

  useEffect(() => {
    let current = true
    setRead({ state: 'loading' })
    // A repository reached over SSH keeps its inventory on this computer, filed under its path.
    const target = ipcOrRuntimeTargetForHostId(hostId)
    // An owner this app cannot name is shown as a failure, never read as this computer.
    if (!target) {
      setRead({ state: 'failed' })
      return
    }
    callRuntimeRpc(target, 'access.list', { project: repo.path }).then(
      (result) => current && setRead({ state: 'ready', result }),
      () => current && setRead({ state: 'failed' })
    )
    return () => {
      current = false
    }
  }, [hostId, repo.path, attempt])

  if (read.state === 'ready') {
    return <AccessInventoryList result={read.result} />
  }
  return (
    <SettingsGroup title={t('settings.accessInventory.title', 'Access inventory')}>
      <div data-settings-row="" className="flex flex-wrap items-center justify-between gap-3 py-3">
        <p className="text-sm text-muted-foreground" role="status">
          {read.state === 'loading'
            ? t('settings.accessInventory.loading', 'Reading the inventory…')
            : t(
                'settings.accessInventory.failed',
                'Couldn’t read the inventory. Check that the host is online and up to date.'
              )}
        </p>
        {read.state === 'failed' ? (
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            <RefreshCw />
            {t('settings.accessInventory.retry', 'Retry')}
          </Button>
        ) : null}
      </div>
    </SettingsGroup>
  )
}

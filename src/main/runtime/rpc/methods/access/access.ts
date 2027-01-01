import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '#shared/execution-host/execution-host'
import type { Repo } from '#shared/repository/repo-types'
import type { AccessItemView, AccessListResult } from '#shared/access/access-item'
import {
  AccessAddParams,
  AccessDueParams,
  AccessListParams,
  AccessRevokeParams
} from '#shared/rpc-contract/access/access-params'
import {
  accessItemView,
  accessProjectPath,
  newAccessItem,
  primaryCheckoutOf,
  undeclaredSecrets
} from '../../../access/access-inventory'
import { defineMethod, notShared } from '../../core'
import type { OrcaRuntimeService } from '../../../orca-runtime'

const isLocalRepo = (repo: Pick<Repo, 'connectionId' | 'executionHostId'>): boolean =>
  getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID

/** One spelling for every registered repository, split by where its folder lives. */
async function registeredPaths(
  runtime: OrcaRuntimeService
): Promise<{ local: Set<string>; remote: Set<string> }> {
  const local = new Set<string>()
  const remote = new Set<string>()
  for (const repo of runtime.listVisibleRepos()) {
    const into = isLocalRepo(repo) ? local : remote
    into.add(await accessProjectPath(repo.path))
  }
  return { local, remote }
}

/** A worktree of a repository files under the repository, which is what the settings screen asks. */
async function projectPath(runtime: OrcaRuntimeService, named: string): Promise<string> {
  const path = await accessProjectPath(named)
  const { local, remote } = await registeredPaths(runtime)
  if (local.has(path) || remote.has(path)) {
    return path
  }
  const primary = await primaryCheckoutOf(path)
  return primary ? accessProjectPath(primary) : path
}

export const ACCESS_METHODS = [
  defineMethod({
    name: 'access.add',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: AccessAddParams,
    handler: async (params, { runtime }): Promise<{ item: AccessItemView }> => {
      const item = newAccessItem(await projectPath(runtime, params.project), params)
      return { item: accessItemView(runtime.getOrchestrationDb().accessItems.addItem(item)) }
    }
  }),

  defineMethod({
    name: 'access.list',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: AccessListParams,
    handler: async (params, { runtime }): Promise<AccessListResult> => {
      const project =
        params.project === undefined ? undefined : await projectPath(runtime, params.project)
      const rows = runtime.getOrchestrationDb().accessItems.listItems(project)
      const { local, remote } = await registeredPaths(runtime)
      // Without --project: everything in the inventory and every repository on this host.
      const paths = project
        ? [project]
        : [...new Set([...rows.map((row) => row.project_path), ...local])]
      return {
        items: rows.map((row) => accessItemView(row)),
        ...(await undeclaredSecrets(paths, rows, remote))
      }
    }
  }),

  defineMethod({
    name: 'access.due',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: AccessDueParams,
    handler: async (params, { runtime }): Promise<{ items: AccessItemView[] }> => {
      const project =
        params.project === undefined ? undefined : await projectPath(runtime, params.project)
      const items = runtime
        .getOrchestrationDb()
        .accessItems.listItems(project)
        .map((row) => accessItemView(row))
        .filter((item) => item.attention.length > 0)
      return { items }
    }
  }),

  defineMethod({
    name: 'access.revoke',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: AccessRevokeParams,
    handler: (params, { runtime }): { item: AccessItemView } => ({
      item: accessItemView(runtime.getOrchestrationDb().accessItems.revokeItem(params.id))
    })
  })
]

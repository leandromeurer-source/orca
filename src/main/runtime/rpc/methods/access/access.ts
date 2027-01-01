import { getRepoRoutingConnectionId } from '#shared/execution-host/execution-host'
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
  undeclaredSecrets
} from '../../../access/access-inventory'
import { defineMethod, notShared } from '../../core'
import type { OrcaRuntimeService } from '../../../orca-runtime'

function remotePaths(runtime: OrcaRuntimeService): Set<string> {
  const repos = runtime.listVisibleRepos()
  const local = new Set(
    repos.filter((repo) => !getRepoRoutingConnectionId(repo)).map((repo) => repo.path)
  )
  return new Set(
    repos
      .filter((repo) => getRepoRoutingConnectionId(repo) && !local.has(repo.path))
      .map((repo) => repo.path)
  )
}

/** The named project, else every project in the inventory and every repository on this host. */
function projectPaths(
  runtime: OrcaRuntimeService,
  named: string | undefined,
  inventoried: readonly string[]
): Promise<string[]> {
  if (named !== undefined) {
    return Promise.resolve([named])
  }
  const local = runtime.listVisibleRepos().filter((repo) => !getRepoRoutingConnectionId(repo))
  return Promise.all(local.map((repo) => accessProjectPath(repo.path))).then((paths) => [
    ...new Set([...inventoried, ...paths])
  ])
}

export const ACCESS_METHODS = [
  defineMethod({
    name: 'access.add',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: AccessAddParams,
    handler: async (params, { runtime }): Promise<{ item: AccessItemView }> => {
      const item = newAccessItem(await accessProjectPath(params.project), params)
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
        params.project === undefined ? undefined : await accessProjectPath(params.project)
      const rows = runtime.getOrchestrationDb().accessItems.listItems(project)
      const paths = await projectPaths(
        runtime,
        project,
        rows.map((row) => row.project_path)
      )
      return {
        items: rows.map((row) => accessItemView(row)),
        ...(await undeclaredSecrets(paths, rows, remotePaths(runtime)))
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
        params.project === undefined ? undefined : await accessProjectPath(params.project)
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

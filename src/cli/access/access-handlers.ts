import type { AccessItemView, AccessListResult } from '#shared/access/access-item'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { resolveRepoPathArgument } from '../projects/repo-path-arguments'

function projectFlag({ flags, cwd, client }: HandlerContext): string | undefined {
  const project = getOptionalStringFlag(flags, 'project')
  return project === undefined
    ? undefined
    : resolveRepoPathArgument(project, cwd, client.isRemote, 'Remote access', '--project')
}

export const ACCESS_HANDLERS: Record<string, CommandHandler> = {
  'access add': async (context) => {
    const { flags, client, json } = context
    // Required here too, so a missing flag is named as one.
    getRequiredStringFlag(flags, 'project')
    const response = await client.call<{ item: AccessItemView }>('access.add', {
      project: projectFlag(context),
      alias: getRequiredStringFlag(flags, 'alias'),
      kind: getRequiredStringFlag(flags, 'kind'),
      purpose: getRequiredStringFlag(flags, 'purpose'),
      level: getRequiredStringFlag(flags, 'level'),
      owner: getRequiredStringFlag(flags, 'owner'),
      expires: getOptionalStringFlag(flags, 'expires'),
      reviewOn: getOptionalStringFlag(flags, 'review-on')
    })
    printResult(response, json, ({ item }) => formatItem(item))
  },

  'access list': async (context) => {
    const response = await context.client.call<AccessListResult>('access.list', {
      project: projectFlag(context)
    })
    printResult(response, context.json, formatList)
  },

  'access due': async (context) => {
    const response = await context.client.call<{ items: AccessItemView[] }>('access.due', {
      project: projectFlag(context)
    })
    printResult(response, context.json, ({ items }) =>
      items.length === 0 ? 'Nothing is due.' : items.map(formatItem).join('\n')
    )
  },

  'access revoke': async ({ flags, client, json }) => {
    const response = await client.call<{ item: AccessItemView }>('access.revoke', {
      id: getRequiredStringFlag(flags, 'id')
    })
    printResult(response, json, ({ item }) => formatItem(item))
  }
}

function formatItem(item: AccessItemView): string {
  const attention = item.attention.length > 0 ? `  ! ${item.attention.join(', ')}` : ''
  return [
    `${item.id} ${item.alias} [${item.kind}] ${item.accessLevel} ${item.status}${attention}`,
    `  project ${item.projectPath}`,
    `  owner ${item.owner}  expires ${item.expiresOn ?? '-'}  review ${item.reviewOn ?? '-'}`,
    `  purpose ${item.purpose}`
  ].join('\n')
}

function formatList({ items, undeclared, unchecked }: AccessListResult): string {
  const lines = items.length === 0 ? ['No access in the inventory.'] : items.map(formatItem)
  lines.push(
    ...undeclared.map(
      ({ projectPath, name }) => `fora do inventário: ${name} (orca.yaml of ${projectPath})`
    ),
    ...unchecked.map(
      ({ projectPath, reason }) => `declared names not checked for ${projectPath}: ${reason}`
    )
  )
  return lines.join('\n')
}

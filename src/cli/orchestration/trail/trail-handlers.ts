import type { TrailEventView } from '#shared/orchestration/event-trail'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import type { CommandHandler } from '../../dispatch/dispatch'
import { printResult } from '../../output/command-result-output'
import { printOrchestrationResult } from '../agent-view'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getOptionalStringFlagAllowingEmpty
} from '../../arguments/flags'
import {
  resolveCoordinatorTerminalHandle,
  runScopedSessionCaller
} from '../identity/terminal-identity'

export const ORCHESTRATION_TRAIL_HANDLERS: Record<string, CommandHandler> = {
  'orchestration trail': async ({ flags, client, json }) => {
    const run = getOptionalStringFlag(flags, 'run')
    const response = await client.call<RpcResultByMethod['orchestration.trail']>(
      'orchestration.trail',
      {
        run,
        // An empty filter reaches the host, which refuses it.
        task: getOptionalStringFlagAllowingEmpty(flags, 'task'),
        entity: getOptionalStringFlagAllowingEmpty(flags, 'entity'),
        limit: getOptionalPositiveIntegerFlag(flags, 'limit'),
        after: getOptionalPositiveIntegerFlag(flags, 'after'),
        from: run
          ? runScopedSessionCaller(flags)
          : await resolveCoordinatorTerminalHandle(flags, client)
      }
    )
    if (!flags.has('full')) {
      printOrchestrationResult(response, json, {
        fields: (value) => ({
          events: value.events.map((event) => ({
            id: event.id,
            at: event.occurredAt,
            by: event.actor ?? undefined,
            entity: event.entity,
            entityId: event.entityId,
            action: event.action,
            taskId: event.taskId ?? undefined,
            change: describeChange(event)
          })),
          runId: value.runId,
          nextAfter: value.nextAfter ?? undefined
        })
      })
      return
    }
    printResult(response, json, ({ events, nextAfter }) => {
      if (events.length === 0) {
        return 'No events found.'
      }
      const lines = events.map(
        (event) =>
          `#${event.id} ${event.occurredAt} ${event.entity} ${event.action} ${event.entityId} task=${event.taskId ?? '-'} by=${event.actor ?? '-'} ${describeChange(event)}`
      )
      if (nextAfter !== null) {
        lines.push(`More events: --after ${nextAfter}`)
      }
      return lines.join('\n')
    })
  }
}

/** The decision in a few words; the whole before and after are in --json --full. */
function describeChange({ before, after }: TrailEventView): string {
  const state = (snapshot: Record<string, unknown>) =>
    [
      snapshot.consumed_at ? 'consumed' : (snapshot.status ?? snapshot.result),
      snapshot.free_text_answer === 1 ? '(free text)' : snapshot.resolution
    ]
      .filter((value) => typeof value === 'string')
      .join(':')
  const hash = after.subject_sha256 ?? after.content_sha256 ?? after.package_sha256
  const parts = [
    before ? `${state(before)} -> ${state(after)}` : state(after),
    typeof hash === 'string' ? `sha=${hash.slice(0, 12)}` : ''
  ]
  return parts.filter(Boolean).join(' ')
}

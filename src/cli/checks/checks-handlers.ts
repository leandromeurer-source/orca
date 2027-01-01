import { stripVTControlCharacters } from 'node:util'
import type { CheckRunView, ChecksRunResult } from '#shared/checks/check-run'
import { ORCA_SESSION_ADDRESS_PREFIX } from '#shared/agent-session/identity/orca-session-address-prefix'
import { getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { createChatCallerEvidence } from '../orchestration/identity/orchestration-compatibility-envelope'
import { resolveCoordinatorTerminalHandle } from '../orchestration/identity/terminal-identity'
import { printResult } from '../output/command-result-output'
import {
  getOptionalWorktreeSelector,
  resolveCurrentWorktreeSelector
} from '../workspace-selection/workspace-selector'

export const CHECKS_HANDLERS: Record<string, CommandHandler> = {
  'checks run': async ({ flags, client, cwd, json }) => {
    const task = getOptionalStringFlag(flags, 'task')
    const response = await client.call<ChecksRunResult>('checks.run', {
      worktree:
        (await getOptionalWorktreeSelector(flags, 'worktree', cwd, client)) ??
        (await resolveCurrentWorktreeSelector(cwd, client)),
      task,
      // Recording under a task needs the coordinator's live handle, as the gate commands do.
      from: task ? await resolveCoordinatorTerminalHandle(flags, client) : callerName()
    })
    printResult(response, json, ({ run }) =>
      run ? formatRun(run) : 'nenhum invariante declarado (orca.yaml has no `checks`).'
    )
    if (response.result.run?.status === 'FAIL') {
      process.exitCode = 1
    }
  },

  'checks show': async (context: HandlerContext) => {
    const { flags, client, cwd, json } = context
    const task = getOptionalStringFlag(flags, 'task')
    const selected = await getOptionalWorktreeSelector(flags, 'worktree', cwd, client)
    const response = await client.call<ChecksRunResult>('checks.show', {
      worktree: selected ?? (task ? undefined : await resolveCurrentWorktreeSelector(cwd, client)),
      task
    })
    printResult(response, json, ({ run }) => (run ? formatRun(run) : 'No check run recorded.'))
  }
}

/** Who asked, as recorded on the run; informational, the host does not verify it. */
function callerName(): string | undefined {
  const chat = createChatCallerEvidence(process.env)?.agentSessionId
  return chat ? `${ORCA_SESSION_ADDRESS_PREFIX}${chat}` : process.env.ORCA_TERMINAL_HANDLE
}

/** Check output comes from the repository; it must not drive the caller's terminal. */
function printable(output: string): string {
  // oxlint-disable-next-line no-control-regex -- removing control characters is the point.
  return stripVTControlCharacters(output).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
}

function formatRun(run: CheckRunView): string {
  const commit = run.commitSha ? run.commitSha.slice(0, 12) : 'no commit'
  const lines = [
    `Checks ${run.status} (${run.id}) at ${commit} ${run.createdAt}`,
    `  checks ${run.checksSha256.slice(0, 12)}  ${run.worktree}`
  ]
  if (run.worktreeDirty) {
    lines.push('  Uncommitted changes: this result does not cover the commit alone.')
  }
  for (const result of run.results) {
    const kind = result.blocking ? 'blocking' : 'optional'
    const exit = result.exitCode ? ` exit ${result.exitCode}` : ''
    lines.push(
      `  ${result.status.padEnd(9)} ${result.id} (${kind}) ${(result.durationMs / 1000).toFixed(1)}s${exit}`
    )
    if (result.status !== 'passed' && result.outputTail.trim()) {
      lines.push(
        ...printable(result.outputTail)
          .trimEnd()
          .split('\n')
          .map((line) => `    | ${line}`)
      )
    }
  }
  return lines.join('\n')
}

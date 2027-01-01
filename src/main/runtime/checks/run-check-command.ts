import { access } from 'node:fs/promises'
import { createOutputSink } from '@orca/process-host/bounded-output-sink'
import { windowsComSpec } from '@orca/process-host/windows-system-binary'
import { runProcess } from '@orca/process-host'
import { redactString, redactTextTail } from '#shared/observability/redactor'
import { errorMessage } from '#shared/errors/error-message'
import type { CheckOutcome } from '#shared/checks/check-run'
import type { OrcaCheck } from '#shared/workspace-setup/orca-yaml-hook-types'
import { promptGuardShellEnv } from '../../git/command-runner/git-environment/git-process-env'
import { dropIncoherentCondaActivationEnv } from '../../pty/shell-startup/conda-activation-env'
import { decodeWindowsShellOutput } from '../../windows/windows-shell-output-decoding'
import { applyHostHookOrcaCliEnv, wslHookOrcaCliEnv } from '../../workspace-hooks/hook-orca-cli-env'
import {
  getHookWslContext,
  type HookRuntimeTarget
} from '../../workspace-hooks/hook-runtime-target'
import { buildPosixRunnerScript } from '../../workspace-hooks/setup-runner-script-text'
import { resolveHookCommand } from '../../workspace-hooks/windows-hook-command'
import { runWslProcess } from '../../wsl/execution/wsl-runner'

export type CheckPlace = { cwd: string; runtimeTarget?: HookRuntimeTarget; signal?: AbortSignal }

/** Run one check to completion or its deadline, keeping only the end of what it printed. */
export async function runCheckCommand(
  check: OrcaCheck,
  place: CheckPlace,
  tailBytes: number
): Promise<CheckOutcome> {
  const sink = createOutputSink(tailBytes, 'tail')
  const collect = (chunk: Buffer | string): void => {
    sink.write(chunk)
  }
  const startedAt = performance.now()
  let code: number | null = null
  let timedOut = false
  try {
    ;({ code, timedOut } = await spawnCheck(check, place, collect))
  } catch (error) {
    collect(`\nCould not start the check: ${errorMessage(error)}`)
  }
  const text =
    process.platform === 'win32'
      ? decodeWindowsShellOutput(sink.buffer())
      : sink.buffer().toString('utf8')
  return {
    id: check.id,
    blocking: check.blocking,
    status: timedOut ? 'timed_out' : code === 0 ? 'passed' : 'failed',
    exitCode: code,
    durationMs: Math.round(performance.now() - startedAt),
    // The row cannot be deleted, so a credential must never reach it.
    outputTail: sink.truncated()
      ? `[earlier output dropped]\n${redactTextTail(text)}`
      : redactString(text)
  }
}

async function spawnCheck(
  check: OrcaCheck,
  { cwd, runtimeTarget, signal }: CheckPlace,
  collect: (chunk: Buffer | string) => void
): Promise<{ code: number | null; timedOut: boolean }> {
  const timeoutMs = check.timeoutSeconds * 1000
  const wsl = getHookWslContext(cwd, runtimeTarget)
  if (wsl) {
    const cli = wslHookOrcaCliEnv()
    return runWslProcess({
      distro: wsl.distro ?? undefined,
      loginPath: 'preferred',
      script: `exec 2>&1\n${cli.scriptPrefix}${buildPosixRunnerScript(check.run)}`,
      shell: 'bash',
      cwd: wsl.linuxPath,
      env: { ...cli.env, ORCA_WORKTREE_PATH: wsl.linuxPath },
      timeoutMs,
      signal,
      onStdout: collect
    })
  }

  const env: NodeJS.ProcessEnv = { ...process.env }
  applyHostHookOrcaCliEnv(env)
  env.ORCA_WORKTREE_PATH = cwd
  dropIncoherentCondaActivationEnv(env)
  const command = await resolveHookCommand(check.run, { failFast: true })
  const windows = process.platform === 'win32'
  try {
    return await runProcess({
      ...(windows
        ? {
            program: windowsComSpec(),
            args: ['/d', '/s', '/c', `"${command.command}"`],
            windowsVerbatimArguments: true
          }
        : {
            program: await posixShell(),
            args: ['-c', `exec 2>&1\n${command.command}`],
            detached: true
          }),
      cwd,
      env: promptGuardShellEnv(env),
      timeoutMs,
      signal,
      // The deadline takes the whole process tree, not only the shell.
      terminationBarrier: true,
      maxOutputBytes: 1,
      onStdout: collect,
      onStderr: collect
    })
  } finally {
    await command.cleanup?.()
  }
}

// Keep /bin/bash wherever it exists; non-FHS Linux has bash only on PATH.
function posixShell(): Promise<string> {
  return access('/bin/bash').then(
    () => '/bin/bash',
    () => 'bash'
  )
}

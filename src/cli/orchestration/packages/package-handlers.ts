import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  MAX_PACKAGE_ROLLBACK_CHARS,
  type ChangePackageView,
  type PackageEvalView
} from '#shared/orchestration/change-package'
import { errorMessage } from '#shared/errors/error-message'
import type { CommandHandler } from '../../dispatch/dispatch'
import { printResult } from '../../output/command-result-output'
import { printOrchestrationResult } from '../agent-view'
import {
  getOptionalStringFlag,
  getOptionalStringFlagAllowingEmpty,
  getRequiredFiniteNumber,
  getRequiredStringFlag
} from '../../arguments/flags'
import { RuntimeClientError } from '../../runtime/connection/types'
import {
  getOptionalWorktreeSelector,
  resolveCurrentWorktreeSelector
} from '../../workspace-selection/workspace-selector'
import { callOrchestrationMutation } from '../recovery/mutation-request'
import {
  resolveCoordinatorTerminalHandle,
  runScopedSessionCaller
} from '../identity/terminal-identity'

export const ORCHESTRATION_PACKAGE_HANDLERS: Record<string, CommandHandler> = {
  'orchestration package-create': async ({ flags, client, cwd, json }) => {
    const rollbackPlan = await readRollbackPlan(
      resolve(cwd, getRequiredStringFlag(flags, 'rollback-file'))
    )
    const result = await callOrchestrationMutation<{ package: ChangePackageView }>(
      client,
      flags,
      'orchestration.packageCreate',
      {
        task: getRequiredStringFlag(flags, 'task'),
        code: getRequiredStringFlag(flags, 'code'),
        version: getRequiredFiniteNumber(flags, 'version'),
        title: getRequiredStringFlag(flags, 'title'),
        kind: getRequiredStringFlag(flags, 'kind'),
        rollbackPlan,
        base: getOptionalStringFlagAllowingEmpty(flags, 'base'),
        worktree: await getOptionalWorktreeSelector(flags, 'worktree', cwd, client),
        // Only used when the task was never dispatched into a workspace of its own.
        currentWorktree: await resolveCurrentWorktreeSelector(cwd, client).catch(() => undefined),
        from: await resolveCoordinatorTerminalHandle(flags, client)
      }
    )
    if (!flags.has('full')) {
      // The hash is whole: gate-create takes it as --subject.
      printOrchestrationResult(result, json, {
        fields: ({ package: pkg }) => ({
          ...packageReceipt(pkg),
          contentSha256: pkg.contentSha256,
          tierReasons: pkg.tierReasons ?? undefined,
          checkRun: pkg.checks.check_run?.status ?? (pkg.checks.declarado ? 'none' : 'undeclared')
        })
      })
      return
    }
    printResult(result, json, ({ package: pkg }) => formatPackage(pkg))
  },

  'orchestration package-eval': async ({ flags, client, json }) => {
    const result = await callOrchestrationMutation<{ eval: PackageEvalView; repeated: boolean }>(
      client,
      flags,
      'orchestration.packageEval',
      {
        package: getRequiredStringFlag(flags, 'package'),
        result: getRequiredStringFlag(flags, 'result'),
        notes: getRequiredStringFlag(flags, 'notes'),
        subject: getOptionalStringFlagAllowingEmpty(flags, 'subject'),
        from: await resolveCoordinatorTerminalHandle(flags, client)
      }
    )
    if (!flags.has('full')) {
      printOrchestrationResult(result, json, {
        fields: (value) => ({
          evalId: value.eval.id,
          packageId: value.eval.packageId,
          result: value.eval.result,
          reviewer: value.eval.reviewer,
          // Said out loud: this call changed nothing and the first verdict stands.
          repeated: value.repeated || undefined
        })
      })
      return
    }
    printResult(
      result,
      json,
      (value) =>
        `Package ${value.eval.packageId}: ${value.eval.result} by ${value.eval.reviewer}${value.repeated ? ' (already recorded)' : ''}`
    )
  },

  'orchestration package-list': async ({ flags, client, json }) => {
    const run = getOptionalStringFlag(flags, 'run')
    const response = await client.call<{ runId: string; packages: ChangePackageView[] }>(
      'orchestration.packageList',
      {
        task: getOptionalStringFlag(flags, 'task'),
        run,
        from: run
          ? runScopedSessionCaller(flags)
          : await resolveCoordinatorTerminalHandle(flags, client)
      }
    )
    if (!flags.has('full')) {
      printOrchestrationResult(response, json, {
        fields: (value) => ({
          packages: value.packages.map((pkg) => ({
            ...packageReceipt(pkg),
            supersededBy: pkg.supersededBy ?? undefined
          })),
          runId: value.runId
        })
      })
      return
    }
    printResult(response, json, ({ packages }) =>
      packages.length === 0 ? 'No packages found.' : packages.map(formatPackage).join('\n\n')
    )
  },

  'orchestration package-show': async ({ flags, client, json }) => {
    const response = await client.call<{ package: ChangePackageView }>(
      'orchestration.packageShow',
      {
        package: getRequiredStringFlag(flags, 'package'),
        from: await resolveCoordinatorTerminalHandle(flags, client)
      }
    )
    printResult(response, json, ({ package: pkg }) => formatPackage(pkg))
  }
}

async function readRollbackPlan(path: string): Promise<string> {
  try {
    const info = await stat(path)
    // UTF-8 needs at most four bytes a character; the host enforces the character limit.
    if (!info.isFile() || info.size > MAX_PACKAGE_ROLLBACK_CHARS * 4) {
      throw new Error('not a small text file')
    }
    return await readFile(path, 'utf8')
  } catch (error) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Could not read --rollback-file ${path}: ${errorMessage(error)}`
    )
  }
}

// A file name comes from the repository; it must not drive the caller's terminal.
// oxlint-disable-next-line no-control-regex -- removing control characters is the point.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g

function packageReceipt(pkg: ChangePackageView) {
  return {
    packageId: pkg.id,
    code: pkg.code,
    version: pkg.version,
    taskId: pkg.taskId,
    commit: pkg.commitSha.slice(0, 12),
    // Packages made before tiers existed have none; none is not Tier 1.
    tier: pkg.tier ?? 'not classified',
    eval: pkg.eval?.result ?? 'none'
  }
}

function formatPackage(pkg: ChangePackageView): string {
  const { checks, eval: evaluation } = pkg
  const run = checks.check_run
  const lines = [
    `${pkg.id} ${pkg.code} v${pkg.version} [${pkg.kind}] "${pkg.title}"`,
    `  task ${pkg.taskId}  proposed by ${pkg.proposedBy}  ${pkg.createdAt}`,
    `  base ${pkg.baseSha}`,
    `  commit ${pkg.commitSha}`,
    `  content_sha256 ${pkg.contentSha256}`,
    `  tier ${pkg.tier ?? 'not classified'}`,
    ...(pkg.tierReasons ?? []).map((reason) => `    - ${reason.replaceAll(CONTROL_CHARS, '?')}`),
    run
      ? `  checks ${run.status}${run.worktree_dirty ? ' (uncommitted changes)' : ''} ${run.id}`
      : `  checks ${checks.declarado ? 'declared, not run on this commit when packaged' : 'none declared'}`,
    evaluation
      ? `  eval ${evaluation.result} by ${evaluation.reviewer} ${evaluation.createdAt}${evaluation.checkRunId ? ` on ${evaluation.checkRunId}` : ''}: ${evaluation.notes}`
      : '  eval none'
  ]
  if (pkg.supersededBy !== null) {
    lines.push(`  superseded by version ${pkg.supersededBy}: this evaluation does not carry over.`)
  }
  lines.push(
    '  rollback plan:',
    ...pkg.rollbackPlan
      .trimEnd()
      .split('\n')
      .map((l) => `    ${l}`)
  )
  return lines.join('\n')
}

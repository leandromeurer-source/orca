import { createHash } from 'node:crypto'
import { lstat, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { readNodeFileWithinLimit } from '#shared/file-content/node-bounded-file-reader'
import type { CheckOutcome, CheckRunView } from '#shared/checks/check-run'
import { MAX_ORCA_YAML_BYTES } from '#shared/workspace-setup/orca-yaml-file-limit'
import type { OrcaCheck } from '#shared/workspace-setup/orca-yaml-hook-types'
import { parseOrcaYamlFile } from '#shared/workspace-setup/orca-yaml'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { orcaYamlPath } from '../../workspace-hooks/orca-yaml-path'
import type { CheckRunRow } from '../orchestration/db/orchestration-records'
import { exposeUtcTimestamp } from '../orchestration/db/utc-timestamp'
import { runCheckCommand, type CheckPlace } from './run-check-command'

// Bounds the stored row: the total is shared out, so many checks keep shorter tails.
const TAIL_BYTES_PER_CHECK = 4 * 1024
const TAIL_BYTES_PER_RUN = 64 * 1024

export type RepositoryChecksRun = Pick<
  CheckRunRow,
  'commit_sha' | 'worktree_dirty' | 'checks_sha256' | 'status' | 'results_json'
>

/** Empty when the folder declares no checks; throws when orca.yaml cannot be trusted to say. */
export async function readDeclaredChecks(place: CheckPlace): Promise<OrcaCheck[]> {
  const { cwd } = place
  // A folder that is gone must not read as "nothing to check".
  await stat(cwd)
  let content: string
  try {
    const { buffer } = await readNodeFileWithinLimit(orcaYamlPath(cwd), MAX_ORCA_YAML_BYTES, {
      regularFileOnly: true
    })
    content = buffer.toString('utf-8')
  } catch (error) {
    if (isENOENT(error)) {
      if (await isCommitted(gitPlace(place), 'orca.yaml')) {
        throw new Error('orca.yaml is committed but missing from the workspace.')
      }
      return []
    }
    throw error
  }
  const hooks = parseOrcaYamlFile(content)
  if (hooks === undefined) {
    throw new Error('orca.yaml could not be parsed.')
  }
  if (hooks?.checksError) {
    throw new Error(`orca.yaml: ${hooks.checksError}`)
  }
  return hooks?.checks ?? []
}

export function hashChecks(checks: readonly OrcaCheck[]): string {
  return createHash('sha256').update(JSON.stringify(checks)).digest('hex')
}

export async function runRepositoryChecks(
  checks: readonly OrcaCheck[],
  place: CheckPlace
): Promise<RepositoryChecksRun> {
  const git = gitPlace(place)
  const commit = await readHead(git)
  const dirtyBefore = commit !== null && (await hasChanges(git, 'normal'))

  const tailBytes = Math.min(TAIL_BYTES_PER_CHECK, Math.floor(TAIL_BYTES_PER_RUN / checks.length))
  const results: CheckOutcome[] = []
  let blocked = false
  for (const check of checks) {
    if (blocked) {
      results.push({
        id: check.id,
        blocking: check.blocking,
        status: 'skipped',
        exitCode: null,
        durationMs: 0,
        outputTail: ''
      })
      continue
    }
    const result = await runCheckCommand(check, place, tailBytes)
    // A caller that gave up gets no record: a stopped check proves nothing either way.
    place.signal?.throwIfAborted()
    results.push(result)
    blocked = check.blocking && result.status !== 'passed'
  }

  // Build output a check leaves untracked is expected; tracked edits or a new HEAD are not.
  const moved =
    commit !== null && ((await readHead(git)) !== commit || (await hasChanges(git, 'no')))
  return {
    commit_sha: commit,
    worktree_dirty: dirtyBefore || moved ? 1 : 0,
    checks_sha256: hashChecks(checks),
    status: blocked ? 'FAIL' : 'PASS',
    results_json: JSON.stringify(results)
  }
}

type GitPlace = { cwd: string; wslDistro?: string }

function gitPlace(place: CheckPlace): GitPlace {
  return { cwd: place.cwd, wslDistro: place.runtimeTarget?.wslDistro ?? undefined }
}

async function isCommitted(git: GitPlace, path: string): Promise<boolean> {
  try {
    await gitExecFileAsync(['cat-file', '-e', `HEAD:./${path}`], git)
    return true
  } catch {
    return false
  }
}

/** Null in a folder that is not a Git checkout or has no commit yet. */
async function readHead(git: GitPlace): Promise<string | null> {
  try {
    const { stdout } = await gitExecFileAsync(['rev-parse', '--verify', 'HEAD'], git)
    return String(stdout).trim() || null
  } catch {
    return null
  }
}

/** `git status` stays silent about files the index was told not to look at. */
async function hidesChanges(git: GitPlace): Promise<boolean> {
  const { stdout } = await gitExecFileAsync(['ls-files', '-v', '-z'], {
    ...git,
    maxBuffer: 64 * 1024 * 1024
  })
  for (const entry of String(stdout).split('\0')) {
    const tag = entry.charAt(0)
    // Lowercase is assume-unchanged; `S` is skip-worktree, legitimate only for absent sparse files.
    if (/[a-z]/.test(tag) || (tag === 'S' && (await isPresent(join(git.cwd, entry.slice(2)))))) {
      return true
    }
  }
  return false
}

async function isPresent(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (isENOENT(error)) {
      return false
    }
    throw error
  }
}

async function hasChanges(git: GitPlace, untracked: 'normal' | 'no'): Promise<boolean> {
  const { stdout } = await gitExecFileAsync(
    ['status', '--porcelain', `--untracked-files=${untracked}`],
    // A huge change list still answers: any output means there are changes.
    { ...git, allowTruncatedOutput: true, terminationBarrier: true }
  )
  return String(stdout).trim().length > 0 || (await hidesChanges(git))
}

export function checkRunView(row: CheckRunRow): CheckRunView {
  return {
    id: row.id,
    runId: row.run_id,
    taskId: row.task_id,
    worktree: row.worktree,
    commitSha: row.commit_sha,
    worktreeDirty: row.worktree_dirty === 1,
    checksSha256: row.checks_sha256,
    status: row.status,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only runRepositoryChecks writes this column, and rows are immutable.
    results: JSON.parse(row.results_json) as CheckOutcome[],
    createdAt: exposeUtcTimestamp(row.created_at) ?? row.created_at,
    createdBy: row.created_by
  }
}

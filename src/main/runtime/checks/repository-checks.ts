import { createHash } from 'node:crypto'
import { lstat, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { readNodeFileWithinLimit } from '#shared/file-content/node-bounded-file-reader'
import type { CheckOutcome, CheckRunView } from '#shared/checks/check-run'
import { MAX_ORCA_YAML_BYTES } from '#shared/workspace-setup/orca-yaml-file-limit'
import type { OrcaCheck } from '#shared/workspace-setup/orca-yaml-hook-types'
import { parseOrcaYamlFile } from '#shared/workspace-setup/orca-yaml'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { unrewrittenGitEnv } from '../../git/command-runner/git-environment/git-process-env'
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

export type DeclaredChecks = {
  /** HEAD as it was before orca.yaml was read; null outside Git or before the first commit. */
  commit: string | null
  checks: OrcaCheck[]
}

/** No checks when the folder declares none; throws when orca.yaml cannot be trusted to say. */
export async function readDeclaredChecks(place: CheckPlace): Promise<DeclaredChecks> {
  const { cwd } = place
  // A folder that is gone must not read as "nothing to check".
  await stat(cwd)
  const commit = await readHead(gitPlace(place))
  let content: string
  try {
    const { buffer } = await readNodeFileWithinLimit(orcaYamlPath(cwd), MAX_ORCA_YAML_BYTES, {
      regularFileOnly: true
    })
    content = buffer.toString('utf-8')
  } catch (error) {
    if (!isENOENT(error)) {
      throw error
    }
    if (commit !== null && (await isCommitted(gitPlace(place), commit, 'orca.yaml'))) {
      throw new Error('orca.yaml is committed but missing from the workspace.')
    }
    if (commit === null && (await holdsRepositories(cwd))) {
      throw new Error(
        'This folder holds several repositories, so it has no checks of its own. Run them in one repository.'
      )
    }
    return { commit, checks: [] }
  }
  return { commit, checks: parseDeclaredChecks(content) }
}

function parseDeclaredChecks(content: string): OrcaCheck[] {
  const hooks = parseOrcaYamlFile(content)
  if (hooks === undefined) {
    throw new Error('orca.yaml could not be parsed.')
  }
  if (hooks?.checksError) {
    throw new Error(`orca.yaml: ${hooks.checksError}`)
  }
  return hooks?.checks ?? []
}

async function holdsRepositories(folder: string): Promise<boolean> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (
      entry.isDirectory() &&
      ((await isPresent(join(folder, entry.name, '.git'))) ||
        (await isPresent(orcaYamlPath(join(folder, entry.name)))))
    ) {
      return true
    }
  }
  return false
}

/** The checks `ref` declares, or null when it has no readable list. */
export async function readChecksAtRef(place: CheckPlace, ref: string): Promise<OrcaCheck[] | null> {
  // A ref is an argument to Git: one that looks like an option is not a branch.
  if (ref.startsWith('-')) {
    return null
  }
  try {
    const { stdout } = await gitExecFileAsync(
      ['cat-file', 'blob', `${ref}:./orca.yaml`],
      gitPlace(place)
    )
    return parseDeclaredChecks(String(stdout))
  } catch {
    return null
  }
}

/** The checks a commit or branch declares; none without an orca.yaml, and unreadable throws. */
export async function declaredChecksAt(place: CheckPlace, ref: string): Promise<OrcaCheck[]> {
  const content = await orcaYamlAt(place, ref)
  return content === null ? [] : parseDeclaredChecks(content)
}

/** The orca.yaml a commit or branch carries, or null when it has none. */
export async function orcaYamlAt(place: CheckPlace, ref: string): Promise<string | null> {
  const git = gitPlace(place)
  const listed = await gitExecFileAsync(['ls-tree', ref, '--', 'orca.yaml'], git)
  if (!String(listed.stdout).trim()) {
    return null
  }
  const { stdout } = await gitExecFileAsync(['cat-file', 'blob', `${ref}:./orca.yaml`], git)
  return String(stdout)
}

export function hashChecks(checks: readonly OrcaCheck[]): string {
  return createHash('sha256').update(JSON.stringify(checks)).digest('hex')
}

export async function runRepositoryChecks(
  { commit, checks }: DeclaredChecks,
  place: CheckPlace
): Promise<RepositoryChecksRun> {
  const git = gitPlace(place)
  // An orca.yaml the commit does not carry (ignored, excluded) is not what that commit declares.
  const dirtyBefore =
    commit !== null && (!(await isCommitted(git, commit, 'orca.yaml')) || (await hasChanges(git)))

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

  // New files count too: a later check may only pass because of them. Build output belongs in .gitignore.
  const moved = commit !== null && ((await readHead(git)) !== commit || (await hasChanges(git)))
  return {
    commit_sha: commit,
    worktree_dirty: dirtyBefore || moved ? 1 : 0,
    checks_sha256: hashChecks(checks),
    status: blocked ? 'FAIL' : 'PASS',
    results_json: JSON.stringify(results)
  }
}

type GitPlace = { cwd: string; wslDistro?: string; env: NodeJS.ProcessEnv }

/** A local `git replace` or grafts file must not stand one commit in for the one being checked. */
function gitPlace(place: CheckPlace): GitPlace {
  return {
    cwd: place.cwd,
    wslDistro: place.runtimeTarget?.wslDistro ?? undefined,
    env: unrewrittenGitEnv()
  }
}

async function isCommitted(git: GitPlace, commit: string, path: string): Promise<boolean> {
  try {
    await gitExecFileAsync(['cat-file', '-e', `${commit}:./${path}`], git)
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
  // The whole repository, not only the subfolder the workspace may be.
  const { stdout: up } = await gitExecFileAsync(['rev-parse', '--show-cdup'], git)
  const root = join(git.cwd, String(up).trim())
  const { stdout } = await gitExecFileAsync(
    ['ls-files', '-v', '-z', '--full-name', '--recurse-submodules', '--', ':/'],
    {
      ...git,
      maxBuffer: 64 * 1024 * 1024
    }
  )
  for (const entry of String(stdout).split('\0')) {
    const tag = entry.charAt(0)
    // Lowercase is assume-unchanged; `S` is skip-worktree, legitimate only for absent sparse files.
    if (/[a-z]/.test(tag) || (tag === 'S' && (await isPresent(join(root, entry.slice(2)))))) {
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

async function hasChanges(git: GitPlace): Promise<boolean> {
  const { stdout } = await gitExecFileAsync(
    // `--ignore-submodules=none` overrides a .gitmodules that hides edits.
    ['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'],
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

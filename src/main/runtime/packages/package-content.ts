import { createHash } from 'node:crypto'
import { gitExecFileAsyncBuffer } from '../../git/command-runner/git-exec-file-buffer'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { unrewrittenGitEnv } from '../../git/command-runner/git-environment/git-process-env'
import { OrchestrationError } from '../orchestration/orchestration-error'
import type { CheckPlace } from '../checks/run-check-command'

const MAX_DIFF_BYTES = 64 * 1024 * 1024

// Every setting that can change the bytes of a diff is pinned, so one content has one hash.
const CANONICAL_DIFF_ARGS = [
  '-c',
  'core.quotePath=true',
  '-c',
  'diff.suppressBlankEmpty=false',
  'diff',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--binary',
  // Keeps .gitattributes from deciding what is shown as text.
  '--text',
  // Full blob ids: content that differs only in CRLF still changes the hash after normalization.
  '--full-index',
  '--no-renames',
  '--no-relative',
  '--diff-algorithm=myers',
  '--no-indent-heuristic',
  '--unified=3',
  '--inter-hunk-context=0',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '--ignore-submodules=none',
  '--submodule=short',
  '-O/dev/null'
]

/** CRLF becomes LF, and hunk headers lose their function name, which comes from local config. */
function normalizeDiff(diff: Buffer): Buffer {
  const text = diff
    .toString('latin1')
    .replaceAll('\r\n', '\n')
    .replace(/^(@@ -\S+ \+\S+ @@).*$/gm, '$1')
  return Buffer.from(text, 'latin1')
}

/** A local `git replace` or grafts file must not change what a commit or its history is. */
function gitPlace(place: CheckPlace): {
  cwd: string
  wslDistro?: string
  env: NodeJS.ProcessEnv
} {
  return {
    cwd: place.cwd,
    wslDistro: place.runtimeTarget?.wslDistro ?? undefined,
    env: unrewrittenGitEnv()
  }
}

/** SHA-256 (lowercase hex) of the canonical diff between two commits; refused when empty. */
export async function packageContentSha256(
  place: CheckPlace,
  baseSha: string,
  commitSha: string
): Promise<string> {
  // GIT_DIFF_OPTS overrides --unified, so it must not reach this diff.
  const git = gitPlace(place)
  delete git.env.GIT_DIFF_OPTS
  const { stdout } = await gitExecFileAsyncBuffer(
    [...CANONICAL_DIFF_ARGS, baseSha, commitSha, '--'],
    { ...git, maxBuffer: MAX_DIFF_BYTES }
  )
  if (stdout.length === 0) {
    throw new OrchestrationError(
      'pacote_vazio',
      `Nothing changes between ${baseSha.slice(0, 12)} and ${commitSha.slice(0, 12)}.`
    )
  }
  return createHash('sha256').update(normalizeDiff(stdout)).digest('hex')
}

/** The full commit id `ref` names; refused when it names none here. */
export async function resolveCommit(place: CheckPlace, ref: string): Promise<string> {
  try {
    if (ref.startsWith('-')) {
      throw new Error('not a ref')
    }
    const { stdout } = await gitExecFileAsync(
      ['rev-parse', '--verify', `${ref}^{commit}`],
      gitPlace(place)
    )
    return String(stdout).trim()
  } catch {
    throw new OrchestrationError(
      'base_invalida',
      `${ref} is not a commit in ${place.cwd}. Fetch it first.`
    )
  }
}

export async function mergeBase(place: CheckPlace, first: string, second: string): Promise<string> {
  try {
    const { stdout } = await gitExecFileAsync(['merge-base', first, second], gitPlace(place))
    return String(stdout).trim()
  } catch {
    throw new OrchestrationError('base_invalida', `${first} and ${second} share no history.`)
  }
}

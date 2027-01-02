export type CheckOutcome = {
  id: string
  blocking: boolean
  /** `skipped`: an earlier blocking check failed. */
  status: 'passed' | 'failed' | 'timed_out' | 'skipped'
  exitCode: number | null
  durationMs: number
  outputTail: string
}

export type CheckRunView = {
  id: string
  runId: string | null
  taskId: string | null
  worktree: string
  commitSha: string | null
  /** Uncommitted changes or a moved HEAD: the result does not cover the commit alone. */
  worktreeDirty: boolean
  checksSha256: string
  status: 'PASS' | 'FAIL'
  results: CheckOutcome[]
  createdAt: string
  createdBy: string
}

/** `run` is null when the repository declares no checks. */
export type ChecksRunResult = { run: CheckRunView | null }

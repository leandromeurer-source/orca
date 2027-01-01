import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '#shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const CHECKS_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['checks', 'run'],
    summary: "Run the repository's orca.yaml checks and record the result",
    rootHelp: { section: 'Orchestration' },
    usage: 'orca checks run [--worktree <selector>] [--task <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree', 'task'],
    notes: [
      'Runs the `checks` of the orca.yaml in that workspace, one at a time, on the host that holds its files. Without --worktree, the workspace containing the current directory.',
      'Each entry: id, run, blocking (default true), timeoutSeconds (5-1800, default 300). The first blocking check that fails skips the rest.',
      'Exits 0 when every blocking check passed and 1 when one failed or timed out. With no checks declared it records nothing and exits 0.',
      'Without Always trust for the repository, the checks list must match the base branch. Trust is about the list: a script it calls can still differ on the branch.',
      "--task records the run as that task's evidence, so only the coordinator of its Run may pass it."
    ]
  },
  {
    path: ['checks', 'show'],
    summary: 'Show the last recorded check run',
    rootHelp: { section: 'Orchestration' },
    usage: 'orca checks show [--worktree <selector>] [--task <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree', 'task'],
    notes: ['Without --worktree or --task, the workspace containing the current directory.']
  }
]

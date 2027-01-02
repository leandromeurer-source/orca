import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '#shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const ORCHESTRATION_PACKAGE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['orchestration', 'package-create'],
    summary: "Record a task's delivery as a versioned, immutable package",
    rootHelp: { section: 'Orchestration' },
    usage:
      'orca orchestration package-create --task <task_id> --code <code> --version <n> --title <text> --kind <code|ddl|data|config|docs> --rollback-file <path> [--base <sha>] [--worktree <selector>] [--from <handle>] [--retry-request <id>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'task',
      'code',
      'version',
      'title',
      'kind',
      'rollback-file',
      'base',
      'worktree',
      'from',
      'retry-request'
    ],
    identityFlagRoles: { from: 'caller' },
    notes: [
      "Packages HEAD of the task's workspace. The base is where the branch left the base branch.",
      'content_sha256 is the SHA-256 of the canonical diff from base to commit; package-show prints it.',
      'Commit first: uncommitted changes are not part of a package.'
    ]
  },
  {
    path: ['orchestration', 'package-eval'],
    summary: "Record an independent reviewer's PASS or FAIL on a package",
    rootHelp: { section: 'Orchestration' },
    usage:
      'orca orchestration package-eval --package <package_id> --result PASS|FAIL --notes <text> [--subject <sha256>] [--from <handle>] [--retry-request <id>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'package',
      'result',
      'notes',
      'subject',
      'from',
      'retry-request'
    ],
    identityFlagRoles: { from: 'caller' },
    notes: [
      'PASS needs a clean green `orca checks run` of the commit with the list the base branch declares.',
      'Whoever proposed the package or worked its task cannot evaluate it. The first evaluation stands.',
      '--subject is the hash you reviewed; a different one is refused.'
    ]
  },
  {
    path: ['orchestration', 'package-list'],
    summary: 'List delivery packages',
    rootHelp: { section: 'Orchestration' },
    usage:
      'orca orchestration package-list [--task <task_id>] [--run <run_id>] [--from <handle>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'task', 'run', 'from'],
    identityFlagRoles: { from: 'caller' },
    notes: ['--run inspects a named Run without binding.']
  },
  {
    path: ['orchestration', 'package-show'],
    summary: "Show a package's hash, commit, checks, evaluation and rollback plan",
    rootHelp: { section: 'Orchestration' },
    usage: 'orca orchestration package-show --package <package_id> [--from <handle>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'package', 'from'],
    identityFlagRoles: { from: 'caller' }
  }
]

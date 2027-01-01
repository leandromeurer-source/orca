import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const ORCHESTRATION_GATE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['orchestration', 'gate-create'],
    summary: 'Create a decision gate blocking a task',
    rootHelp: { section: 'Orchestration' },
    usage:
      'orca orchestration gate-create --task <task_id> --question <text> [--options <json_array>] [--subject <sha256> --approval-option <text> [--subject-kind <kind>] [--subject-ref <text>] [--expires-minutes <n>]] [--from <handle>] [--retry-request <id>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'task',
      'question',
      'options',
      'subject',
      'subject-kind',
      'subject-ref',
      'approval-option',
      'expires-minutes',
      'from',
      'retry-request'
    ],
    identityFlagRoles: { from: 'caller' },
    notes: [
      '--subject binds the answer to that content: only --approval-option approves it.',
      '--subject-kind is result, commit, diff, plan, spec, package or other (default).',
      'An approval gate expires after 1440 minutes; --expires-minutes 0 never expires.'
    ]
  },
  {
    path: ['orchestration', 'gate-resolve'],
    summary: 'Resolve a pending decision gate',
    rootHelp: { section: 'Orchestration' },
    usage:
      'orca orchestration gate-resolve --id <gate_id> --resolution <text> [--from <handle>] [--retry-request <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'resolution', 'from', 'retry-request'],
    identityFlagRoles: { from: 'caller' }
  },
  {
    path: ['orchestration', 'gate-consume'],
    summary: 'Use an approved gate once, for the content it approved',
    rootHelp: { section: 'Orchestration' },
    usage:
      'orca orchestration gate-consume --id <gate_id> (--subject <sha256> | --package <package_id> [--commit <sha>]) [--from <handle>] [--retry-request <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'subject', 'package', 'commit', 'from', 'retry-request'],
    identityFlagRoles: { from: 'caller' },
    notes: [
      '--package spends a package gate: --commit (default: HEAD of its workspace) must be the packaged commit,',
      'and the package needs a PASS and no newer version.',
      'Refuses with pendente, negado, vencido, ja_usado, conteudo_mudou, nao_encontrado or nao_e_aprovacao.'
    ]
  },
  {
    path: ['orchestration', 'gate-list'],
    summary: 'List decision gates',
    rootHelp: { section: 'Orchestration' },
    usage:
      'orca orchestration gate-list [--task <task_id>] [--status <status>] [--run <run_id>] [--from <handle>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'task', 'status', 'run', 'from'],
    identityFlagRoles: { from: 'caller' },
    notes: ['--run inspects a named Run without binding; otherwise gates are scoped to the caller.']
  }
]

import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '#shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const ORCHESTRATION_TRAIL_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['orchestration', 'trail'],
    summary: "Show a Run's append-only trail of decisions and deliveries",
    rootHelp: { section: 'Orchestration' },
    usage:
      'orca orchestration trail [--run <run_id>] [--task <task_id>] [--entity <decision_gate|change_package|package_eval|check_run>] [--limit <n>] [--after <event_id>] [--from <handle>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'run', 'task', 'entity', 'limit', 'after', 'from'],
    identityFlagRoles: { from: 'caller' },
    notes: [
      'Oldest first, 200 events by default and at most 1000; --after takes the last id read.',
      '--run inspects a named Run without binding, including one a reset or retention removed.',
      'Events cannot be changed or deleted. Check runs without a --task belong to no Run.'
    ]
  }
]

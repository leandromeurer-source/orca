import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '#shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const ACCESS_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['access', 'add'],
    summary: "Add an access to a project's inventory (names and metadata, never values)",
    rootHelp: { section: 'Orchestration' },
    usage:
      'orca access add --project <folder> --alias <name> --kind <secret|connector|mcp|paired_host|other> --purpose <text> --level <read_only|file_import|write> --owner <text> [--expires YYYY-MM-DD] [--review-on YYYY-MM-DD] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'project',
      'alias',
      'kind',
      'purpose',
      'level',
      'owner',
      'expires',
      'review-on'
    ],
    notes: [
      'The inventory is a record only: it neither grants nor blocks access. Never pass a value, token or key.',
      'One entry per project and alias. Revoke it first to register it again, which renews the same entry.'
    ]
  },
  {
    path: ['access', 'list'],
    summary: 'List the access inventory and the declared secret names missing from it',
    rootHelp: { section: 'Orchestration' },
    usage: 'orca access list [--project <folder>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'project'],
    notes: [
      'Names under `secrets` in a project’s orca.yaml without an entry show as "fora do inventário". Only names are read.'
    ]
  },
  {
    path: ['access', 'revoke'],
    summary: 'Mark an inventory entry revoked',
    rootHelp: { section: 'Orchestration' },
    usage: 'orca access revoke --id <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id'],
    notes: ['Marks the record only: revoke the real token or key where it was issued.']
  },
  {
    path: ['access', 'due'],
    summary: 'List access that expired, expires soon, or needs a review',
    rootHelp: { section: 'Orchestration' },
    usage: 'orca access due [--project <folder>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'project'],
    notes: [
      'Due: past its expiry date, expiring or up for review within 30 days, or with no review date. Revoked entries are left out.'
    ]
  }
]

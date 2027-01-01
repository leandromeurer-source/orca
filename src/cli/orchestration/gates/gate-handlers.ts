import type { CommandHandler } from '../../dispatch/dispatch'
import { printResult } from '../../output/command-result-output'
import { printOrchestrationResult } from '../agent-view'
import {
  getOptionalJsonFlag,
  getPresentNonNegativeIntegerFlag,
  getOptionalStringFlag,
  getOptionalStringFlagAllowingEmpty,
  getRequiredStringFlag
} from '../../arguments/flags'
import { callOrchestrationMutation } from '../recovery/mutation-request'
import {
  resolveCoordinatorTerminalHandle,
  runScopedSessionCaller
} from '../identity/terminal-identity'
import { ORCHESTRATION_GATE_APPROVAL_RUNTIME_CAPABILITY } from '#shared/orchestration/orchestration-runtime-capabilities'
import { RuntimeClientError } from '../../runtime/connection/types'
import {
  SHORT_SUBJECT_HASH_LENGTH,
  type GateSituation
} from '#shared/orchestration/decision-gate-approval'

type GateView = {
  id: string
  task_id: string
  status: string
  situation?: GateSituation
  subject_kind?: string | null
  subject_sha256?: string | null
  subject_ref?: string | null
  expires_at?: string | null
  consumed_at?: string | null
  consumed_by?: string | null
}

export const ORCHESTRATION_GATE_HANDLERS: Record<string, CommandHandler> = {
  'orchestration gate-create': async ({ flags, client, json }) => {
    // Empty values are sent so the host refuses them instead of opening a common gate.
    const approval = {
      subject: getOptionalStringFlagAllowingEmpty(flags, 'subject'),
      subjectKind: getOptionalStringFlagAllowingEmpty(flags, 'subject-kind'),
      subjectRef: getOptionalStringFlagAllowingEmpty(flags, 'subject-ref'),
      approvalOption: getOptionalStringFlagAllowingEmpty(flags, 'approval-option'),
      expiresMinutes: getPresentNonNegativeIntegerFlag(flags, 'expires-minutes')
    }
    // An older host drops these fields and would open a common gate.
    if (Object.values(approval).some((value) => value !== undefined)) {
      const { capabilities } = await client.ensureOrchestrationContractCompatible()
      if (!capabilities.includes(ORCHESTRATION_GATE_APPROVAL_RUNTIME_CAPABILITY)) {
        throw new RuntimeClientError(
          'unsupported_capability',
          "This Orca doesn't support approval gates (gate-create --subject) yet."
        )
      }
    }
    const result = await callOrchestrationMutation<{
      gate: GateView
    }>(client, flags, 'orchestration.gateCreate', {
      task: getRequiredStringFlag(flags, 'task'),
      question: getRequiredStringFlag(flags, 'question'),
      options: getOptionalJsonFlag(flags, 'options'),
      ...approval,
      from: await resolveCoordinatorTerminalHandle(flags, client)
    })
    // The row echoes the question and options the caller just sent.
    if (!flags.has('full')) {
      printOrchestrationResult(result, json, { fields: (value) => gateReceipt(value.gate) })
      return
    }
    printResult(
      result,
      json,
      (value) =>
        `Gate ${value.gate.id} created for task ${value.gate.task_id} [${value.gate.status}]`
    )
  },

  'orchestration gate-resolve': async ({ flags, client, json }) => {
    const result = await callOrchestrationMutation<{
      gate: GateView & { resolution: string }
    }>(client, flags, 'orchestration.gateResolve', {
      id: getRequiredStringFlag(flags, 'id'),
      resolution: getRequiredStringFlag(flags, 'resolution'),
      from: await resolveCoordinatorTerminalHandle(flags, client)
    })
    if (!flags.has('full')) {
      printOrchestrationResult(result, json, { fields: (value) => gateReceipt(value.gate) })
      return
    }
    printResult(result, json, (value) => `Gate ${value.gate.id} resolved: ${value.gate.resolution}`)
  },

  'orchestration gate-consume': async ({ flags, client, json }) => {
    const result = await callOrchestrationMutation<{ gate: GateView }>(
      client,
      flags,
      'orchestration.gateConsume',
      {
        id: getRequiredStringFlag(flags, 'id'),
        // The host refuses when neither or both of --subject and --package come.
        subject: getOptionalStringFlagAllowingEmpty(flags, 'subject'),
        package: getOptionalStringFlagAllowingEmpty(flags, 'package'),
        commit: getOptionalStringFlagAllowingEmpty(flags, 'commit'),
        from: await resolveCoordinatorTerminalHandle(flags, client)
      }
    )
    if (!flags.has('full')) {
      printOrchestrationResult(result, json, {
        fields: (value) => ({
          ...gateReceipt(value.gate),
          consumedAt: value.gate.consumed_at,
          consumedBy: value.gate.consumed_by
        })
      })
      return
    }
    printResult(result, json, (value) => `Gate ${value.gate.id} consumed`)
  },

  'orchestration gate-list': async ({ flags, client, json }) => {
    const run = getOptionalStringFlag(flags, 'run')
    // Named runs can be inspected without resolving a pane identity.
    const from = run
      ? runScopedSessionCaller(flags)
      : await resolveCoordinatorTerminalHandle(flags, client)
    const result = await client.call<{
      gates: (GateView & { question: string; options?: string })[]
      count: number
      runId?: string
    }>('orchestration.gateList', {
      task: getOptionalStringFlag(flags, 'task'),
      status: getOptionalStringFlag(flags, 'status'),
      run,
      from
    })
    if (!flags.has('full')) {
      // Rows also carry resolutions and timestamps that no next command takes.
      printOrchestrationResult(result, json, {
        fields: (value) => ({
          gates: value.gates.map((gate) => ({
            id: gate.id,
            taskId: gate.task_id,
            status: gate.status,
            ...approvalFields(gate),
            question: gate.question,
            options: gate.options && gate.options !== '[]' ? gate.options : undefined
          })),
          runId: value.runId
        })
      })
      return
    }
    printResult(result, json, (value) => {
      if (value.gates.length === 0) {
        return 'No gates found.'
      }
      return value.gates
        .map((gate) => {
          const hash = shortHash(gate.subject_sha256)
          const subject = hash ? ` ${gate.subject_kind}=${hash}` : ''
          return `${gate.id} task=${gate.task_id} [${hash ? (gate.situation ?? gate.status) : gate.status}]${subject} "${gate.question}"`
        })
        .join('\n')
    })
  }
}

function shortHash(sha256: string | null | undefined): string | undefined {
  return sha256?.slice(0, SHORT_SUBJECT_HASH_LENGTH)
}

/** Empty for a common gate, so its receipt is unchanged. */
function approvalFields(gate: GateView) {
  if (!gate.subject_sha256) {
    return {}
  }
  return {
    situation: gate.situation,
    subject: shortHash(gate.subject_sha256),
    subjectKind: gate.subject_kind,
    subjectRef: gate.subject_ref ?? undefined,
    // Null is said out loud: this approval never expires.
    expiresAt: gate.expires_at
  }
}

function gateReceipt(gate: GateView) {
  return { gateId: gate.id, taskId: gate.task_id, status: gate.status, ...approvalFields(gate) }
}

// What gates need from packages. Kept apart from package-access, which imports the gate's Run rules.
import type {
  ChangePackageRow,
  RunRow,
  TaskRow
} from '../../../../orchestration/db/orchestration-records'
import type { GateApproval } from '../../../../orchestration/db/decision-gates/decision-gate-approval'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { OrchestrationAccessRuleInput } from '../access/orchestration-method-access'

type RunInput = OrchestrationAccessRuleInput<unknown>

export function packageNotFound(id: string): OrchestrationError {
  return new OrchestrationError('pacote_nao_encontrado', `Package not found: ${id}`)
}

/** A gate consumed for a package must belong to the package's Run. */
export function requireRunPackage(input: RunInput, run: RunRow, id: string): ChangePackageRow {
  const pkg = input.ctx.runtime.getOrchestrationDb().changePackages.getPackage(id)
  if (!pkg || pkg.run_id !== run.id) {
    throw packageNotFound(id)
  }
  return pkg
}

/** A gate approves a package only by naming it: the id is what is spent, never a bare hash. */
export function requireGateBinding(input: RunInput, task: TaskRow, approval: GateApproval): void {
  const packages = input.ctx.runtime.getOrchestrationDb().changePackages
  if (approval.kind === 'package') {
    const pkg = approval.ref ? packages.getPackage(approval.ref) : undefined
    if (
      !pkg ||
      pkg.run_id !== task.run_id ||
      pkg.task_id !== task.id ||
      pkg.content_sha256 !== approval.sha256
    ) {
      throw new OrchestrationError(
        'invalid_argument',
        '--subject-kind package needs --subject-ref naming a package of this task, and --subject equal to its hash.'
      )
    }
  } else if (packages.hasRunPackageWithHash(task.run_id, approval.sha256)) {
    throw new OrchestrationError(
      'invalid_argument',
      '--subject is the hash of a package: use --subject-kind package --subject-ref <packageId>.'
    )
  }
}

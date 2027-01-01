import { splitWorktreeIdForFilesystem } from '#shared/worktree/id'
import type { PackageChecks, PackageKind } from '#shared/orchestration/change-package'
import { classifyPackageTier, type PackageTier } from '#shared/orchestration/package-tier'
import { parseOrcaYamlFile } from '#shared/workspace-setup/orca-yaml'
import { checkPlace, baseBranchRef, requireTaskWorktree } from '../checks/check-admission'
import { declaredChecksAt, hashChecks, orcaYamlAt } from '../checks/repository-checks'
import type { OrcaRuntimeService } from '../orca-runtime'
import type { OrchestrationDb } from '../orchestration/db/orchestration-db'
import type { ChangePackageRow } from '../orchestration/db/orchestration-records'
import { OrchestrationError } from '../orchestration/orchestration-error'
import type { CheckPlace } from '../checks/run-check-command'
import { changedPaths, mergeBase, packageContentSha256, resolveCommit } from './package-content'

export type PackageSource = {
  worktree: string
  repository_id: string
  base_sha: string
  commit_sha: string
  content_sha256: string
  checks_json: string
  tier: PackageTier['tier']
  tier_reasons_json: string
}

/** The task's one workspace wins over the caller's current one; `--worktree` wins over both. */
export function packageWorktreeSelector(
  runtime: OrcaRuntimeService,
  taskId: string,
  named: { worktree?: string; currentWorktree?: string }
): string {
  const placed = runtime.getOrchestrationDb().checkRuns.taskWorktreeIds(taskId)
  const selector =
    named.worktree ??
    (placed.length === 1 && splitWorktreeIdForFilesystem(placed[0])
      ? `id:${placed[0]}`
      : named.currentWorktree)
  if (!selector) {
    throw new Error(`Name the task's workspace with --worktree.`)
  }
  return selector
}

/** Reads what a new package records from the task's workspace. */
export async function readPackageSource(
  runtime: OrcaRuntimeService,
  input: { taskId: string; selector: string; base?: string; kind: PackageKind }
): Promise<PackageSource> {
  const { workspace, place } = await checkPlace(runtime, input.selector)
  requireTaskWorktree(runtime, input.taskId, workspace)
  const commit = await resolveCommit(place, 'HEAD')
  const repo = workspace.repo
  const baseRef = repo ? await baseBranchRef(repo, place) : null
  // Without a base branch nothing says where the branch starts, so the diff could hide commits.
  if (!repo || !baseRef) {
    throw new OrchestrationError(
      'base_desconhecida',
      'A package needs a repository with a known base branch. Set its base ref and retry.'
    )
  }
  const base = await mergeBase(place, baseRef, commit)
  // A later base leaves commits out; an earlier one hides what the branch undoes of the base.
  if (input.base !== undefined && (await resolveCommit(place, input.base)) !== base) {
    throw new OrchestrationError(
      'base_invalida',
      `--base must be where this branch leaves ${baseRef}: ${base}.`
    )
  }
  const content = await packageContentSha256(place, base, commit)
  const declared = await declaredChecksAt(place, commit)
  const run = runtime.getOrchestrationDb().checkRuns.latestCheckRunForCommit(commit)
  const checks: PackageChecks = {
    base_ref: baseRef,
    declarado: declared.length > 0,
    checks_sha256: declared.length > 0 ? hashChecks(declared) : null,
    check_run: run
      ? {
          id: run.id,
          commit_sha: commit,
          status: run.status,
          worktree_dirty: run.worktree_dirty === 1,
          checks_sha256: run.checks_sha256
        }
      : null
  }
  const { tier, reasons } = await classifyPackage(place, {
    kind: input.kind,
    baseRef,
    base,
    commit
  })
  return {
    tier,
    tier_reasons_json: JSON.stringify(reasons),
    worktree: workspace.id,
    repository_id: repo.id,
    base_sha: base,
    commit_sha: commit,
    content_sha256: content,
    checks_json: JSON.stringify(checks)
  }
}

/** `approval.sensitivePaths` of one version of orca.yaml; null when it declares none. */
async function sensitivePathsAt(place: CheckPlace, ref: string): Promise<string[] | null> {
  const content = await orcaYamlAt(place, ref)
  if (content === null) {
    return null
  }
  const hooks = parseOrcaYamlFile(content)
  if (hooks === undefined || hooks?.approvalError) {
    throw new OrchestrationError(
      'aprovacao_invalida',
      `orca.yaml at ${ref}: ${hooks?.approvalError ?? 'could not be parsed.'}`
    )
  }
  return hooks?.approval?.sensitivePaths ?? null
}

async function classifyPackage(
  place: CheckPlace,
  input: { kind: PackageKind; baseRef: string; base: string; commit: string }
): Promise<PackageTier> {
  const commit = await sensitivePathsAt(place, input.commit)
  let base: string[] | null = null
  let baseBroken = false
  try {
    base = await sensitivePathsAt(place, input.baseRef)
  } catch (error) {
    if (!(error instanceof OrchestrationError)) {
      throw error
    }
    // Refusing here would also refuse the branch that repairs the base; the built-in list stands.
    baseBroken = true
  }
  const changed = await changedPaths(place, input.base, input.commit)
  const result = classifyPackageTier({
    kind: input.kind,
    changedPaths: changed.paths,
    prefix: changed.prefix,
    declared: { base, commit }
  })
  return baseBroken
    ? { tier: 2, reasons: [`orca.yaml inválido em ${input.baseRef}`, ...result.reasons] }
    : result
}

/** What a PASS stands on: a clean green run of the base branch's checks on this commit.
 *  Returns that run's id, or null when neither the base nor the commit declares checks. */
export async function requirePassEvidence(
  runtime: OrcaRuntimeService,
  pkg: ChangePackageRow
): Promise<string | null> {
  const { workspace, place } = await checkPlace(runtime, `id:${pkg.worktree}`)
  const baseRef = workspace.repo ? await baseBranchRef(workspace.repo, place) : null
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only package-create writes this column, and rows are immutable.
  const packaged = (JSON.parse(pkg.checks_json) as PackageChecks).base_ref
  // The base branch is what the branch is judged against; it must not change after the fact.
  if (baseRef !== packaged) {
    throw new OrchestrationError(
      'base_desconhecida',
      `Package ${pkg.id} was made against ${packaged}, and the base branch is now ${baseRef ?? 'unknown'}.`
    )
  }
  if (pkg.base_sha !== (await mergeBase(place, baseRef, pkg.commit_sha))) {
    throw new OrchestrationError(
      'base_invalida',
      `Package ${pkg.id} no longer starts where its branch leaves ${baseRef}. Create a new version.`
    )
  }
  const required = await declaredChecksAt(place, baseRef)
  const declared = await declaredChecksAt(place, pkg.commit_sha)
  if (required.length === 0 && declared.length === 0) {
    return null
  }
  if (declared.length === 0) {
    throw new OrchestrationError(
      'checks_alterados',
      `The commit removes the checks that ${baseRef} declares.`
    )
  }
  const run = runtime.getOrchestrationDb().checkRuns.latestCheckRunForCommit(pkg.commit_sha)
  if (!run || run.status !== 'PASS' || run.worktree_dirty !== 0) {
    throw new OrchestrationError(
      'checks_pendentes',
      `The latest check run of ${pkg.commit_sha.slice(0, 12)} is not a clean PASS. Run orca checks run on that commit.`
    )
  }
  // A base without checks has nothing to weaken: the commit's own first list is what ran.
  if (run.checks_sha256 !== hashChecks(required.length > 0 ? required : declared)) {
    throw new OrchestrationError(
      'checks_alterados',
      `The check run did not use the list of checks that ${baseRef} declares.`
    )
  }
  return run.id
}

/** The package's hash, but only for its exact commit: another commit with the same diff can still
 *  merge differently (a `merge -s ours` of the base drops what the base added). */
export async function packagedContentSha256(
  runtime: OrcaRuntimeService,
  pkg: ChangePackageRow,
  commit: string | undefined
): Promise<string> {
  const { place } = await checkPlace(runtime, `id:${pkg.worktree}`)
  const current = await resolveCommit(place, commit ?? 'HEAD')
  if (current !== pkg.commit_sha) {
    throw new OrchestrationError(
      'conteudo_mudou',
      `The content changed: package ${pkg.id} is commit ${pkg.commit_sha}, not ${current}. Create a new version.`
    )
  }
  return pkg.content_sha256
}

/** A package is merged only on an independent PASS, and only while it is the newest of its code. */
export function requireMergeablePackage(db: OrchestrationDb, pkg: ChangePackageRow): void {
  const newer = db.changePackages.newerVersion(pkg.code, pkg.version)
  if (newer !== null) {
    throw new OrchestrationError(
      'pacote_substituido',
      `Package ${pkg.code} v${pkg.version} was replaced by v${newer}.`
    )
  }
  if (db.changePackages.getEval(pkg.id)?.result !== 'PASS') {
    throw new OrchestrationError('pacote_sem_pass', `Package ${pkg.id} has no PASS evaluation.`)
  }
}

import type { OrcaHooks } from '../orca-yaml-hook-types'

/** The `checks` commands as an approval review shows them; empty when orca.yaml declares none. */
export function getChecksReviewContent(yamlHooks: OrcaHooks | null): string {
  return (yamlHooks?.checks ?? []).map((check) => `# check ${check.id}\n${check.run}`).join('\n')
}

import { asPlainRecord } from '../validation/plain-record'
import type { OrcaApproval } from './orca-yaml-hook-types'

const MAX_SENSITIVE_PATHS = 200
const MAX_PATTERN_CHARS = 256
// Bounds backtracking in the compiled pattern.
const MAX_WILDCARDS = 10

// All or nothing: dropping one bad pattern would quietly leave a path unguarded.
export function normalizeOrcaApproval(value: unknown): {
  approval?: OrcaApproval
  approvalError?: string
} {
  if (value === undefined || value === null) {
    return {}
  }
  const record = asPlainRecord(value)
  if (!record) {
    return { approvalError: 'approval must be a mapping.' }
  }
  const unknown = Object.keys(record).find((key) => key !== 'sensitivePaths')
  if (unknown !== undefined) {
    return { approvalError: `approval has unknown field "${unknown}". Use sensitivePaths.` }
  }
  const { sensitivePaths } = record
  if (
    !Array.isArray(sensitivePaths) ||
    sensitivePaths.length === 0 ||
    sensitivePaths.length > MAX_SENSITIVE_PATHS
  ) {
    return {
      approvalError: `approval.sensitivePaths must list 1 to ${MAX_SENSITIVE_PATHS} patterns.`
    }
  }
  const patterns: string[] = []
  for (const [index, entry] of sensitivePaths.entries()) {
    const pattern = typeof entry === 'string' ? entry.trim() : ''
    if (
      !pattern ||
      pattern.length > MAX_PATTERN_CHARS ||
      pattern.startsWith('!') ||
      pattern.includes('\\') ||
      (pattern.match(/\*+|\?/g)?.length ?? 0) > MAX_WILDCARDS
    ) {
      return {
        approvalError: `approval.sensitivePaths[${index}] must be a glob with "/" separators, at most ${MAX_PATTERN_CHARS} characters, ${MAX_WILDCARDS} wildcards and no "!".`
      }
    }
    patterns.push(pattern)
  }
  return { approval: { sensitivePaths: patterns } }
}

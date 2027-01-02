import { sensitivePathProblem } from '../orchestration/sensitive-path-pattern'
import { asPlainRecord } from '../validation/plain-record'
import type { OrcaApproval } from './orca-yaml-hook-types'

const MAX_SENSITIVE_PATHS = 200
const MAX_PATTERN_CHARS = 256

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
    const problem =
      !pattern || pattern.length > MAX_PATTERN_CHARS
        ? `it must be text of 1 to ${MAX_PATTERN_CHARS} characters`
        : sensitivePathProblem(pattern)
    if (problem) {
      return { approvalError: `approval.sensitivePaths[${index}] is not usable: ${problem}.` }
    }
    patterns.push(pattern)
  }
  return { approval: { sensitivePaths: patterns } }
}

import { asPlainRecord } from '../validation/plain-record'
import { MAX_ORCA_YAML_COLLECTION_ENTRIES } from './orca-yaml-file-limit'
import type { OrcaCheck } from './orca-yaml-hook-types'

const CHECK_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/
const MAX_CHECK_RUN_CHARS = 1_000
const MIN_CHECK_TIMEOUT_SECONDS = 5
const MAX_CHECK_TIMEOUT_SECONDS = 1_800
const DEFAULT_CHECK_TIMEOUT_SECONDS = 300
const CHECK_FIELDS = new Set(['id', 'run', 'blocking', 'timeoutSeconds'])

// All or nothing: running only the valid entries would record a PASS that skipped a gate.
export function normalizeOrcaChecks(value: unknown): {
  checks?: OrcaCheck[]
  checksError?: string
} {
  if (value === undefined || value === null) {
    return {}
  }
  if (!Array.isArray(value)) {
    return { checksError: 'checks must be a list.' }
  }
  if (value.length > MAX_ORCA_YAML_COLLECTION_ENTRIES) {
    return { checksError: `At most ${MAX_ORCA_YAML_COLLECTION_ENTRIES} checks are supported.` }
  }
  const checks: OrcaCheck[] = []
  const ids = new Set<string>()
  for (const [index, entry] of value.entries()) {
    const check = parseCheck(entry, `checks[${index}]`)
    if (typeof check === 'string') {
      return { checksError: check }
    }
    if (ids.has(check.id)) {
      return { checksError: `checks[${index}] repeats id "${check.id}".` }
    }
    ids.add(check.id)
    checks.push(check)
  }
  return checks.length > 0 ? { checks } : {}
}

/** The check, or why it is refused. */
function parseCheck(entry: unknown, at: string): OrcaCheck | string {
  const record = asPlainRecord(entry)
  if (!record) {
    return `${at} must be a mapping.`
  }
  const unknown = Object.keys(record).find((key) => !CHECK_FIELDS.has(key))
  if (unknown !== undefined) {
    return `${at} has unknown field "${unknown}". Use id, run, blocking or timeoutSeconds.`
  }
  const { id, run, blocking = true, timeoutSeconds = DEFAULT_CHECK_TIMEOUT_SECONDS } = record
  if (typeof id !== 'string' || !CHECK_ID_PATTERN.test(id)) {
    return `${at}.id must be 1-40 letters, numbers, hyphens or underscores.`
  }
  if (typeof run !== 'string' || !run.trim() || run.length > MAX_CHECK_RUN_CHARS) {
    return `${at}.run must be a command of at most ${MAX_CHECK_RUN_CHARS} characters.`
  }
  if (typeof blocking !== 'boolean') {
    return `${at}.blocking must be true or false.`
  }
  if (
    typeof timeoutSeconds !== 'number' ||
    !Number.isInteger(timeoutSeconds) ||
    timeoutSeconds < MIN_CHECK_TIMEOUT_SECONDS ||
    timeoutSeconds > MAX_CHECK_TIMEOUT_SECONDS
  ) {
    return `${at}.timeoutSeconds must be a whole number from ${MIN_CHECK_TIMEOUT_SECONDS} to ${MAX_CHECK_TIMEOUT_SECONDS}.`
  }
  return { id, run: run.trim(), blocking, timeoutSeconds }
}

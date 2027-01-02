import { describe, expect, it } from 'vitest'
import { parseOrcaYaml } from './orca-yaml'

const checksOf = (yaml: string) => {
  const hooks = parseOrcaYaml(yaml)
  return { checks: hooks?.checks, error: hooks?.checksError }
}

describe('orca.yaml checks', () => {
  it('reads each check and fills the defaults', () => {
    expect(
      checksOf(
        'checks:\n  - id: types\n    run: pnpm tc\n  - id: lint_2\n    run: pnpm lint\n    blocking: false\n    timeoutSeconds: 5\n'
      )
    ).toEqual({
      checks: [
        { id: 'types', run: 'pnpm tc', blocking: true, timeoutSeconds: 300 },
        { id: 'lint_2', run: 'pnpm lint', blocking: false, timeoutSeconds: 5 }
      ],
      error: undefined
    })
  })

  // A refused entry must drop the whole list: running the rest would record a PASS that skipped a gate.
  it.each([
    ['a list that is not a list', 'checks: pnpm test', 'checks must be a list'],
    ['a bare entry', 'checks:\n  - pnpm test', 'checks[0] must be a mapping'],
    ['an unknown field', 'checks:\n  - {id: a, run: x, blockng: false}', 'unknown field "blockng"'],
    ['a missing id', 'checks:\n  - {run: x}', 'checks[0].id'],
    ['an id with a space', 'checks:\n  - {id: "a b", run: x}', 'checks[0].id'],
    ['an id over 40', `checks:\n  - {id: ${'a'.repeat(41)}, run: x}`, 'checks[0].id'],
    ['a repeated id', 'checks:\n  - {id: a, run: x}\n  - {id: a, run: y}', 'repeats id "a"'],
    ['a missing run', 'checks:\n  - {id: a}', 'checks[0].run'],
    ['a run over 1000', `checks:\n  - {id: a, run: ${'x'.repeat(1001)}}`, 'checks[0].run'],
    ['a blocking that is text', 'checks:\n  - {id: a, run: x, blocking: "false"}', 'blocking'],
    ['a timeout under 5', 'checks:\n  - {id: a, run: x, timeoutSeconds: 4}', 'timeoutSeconds'],
    ['a timeout over 1800', 'checks:\n  - {id: a, run: x, timeoutSeconds: 1801}', 'timeoutSeconds']
  ])('refuses %s', (_name, yaml, message) => {
    const parsed = checksOf(yaml)
    expect(parsed.checks).toBeUndefined()
    expect(parsed.error).toContain(message)
  })
})

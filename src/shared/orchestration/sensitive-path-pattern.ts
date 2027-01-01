export const MAX_BRACE_ALTERNATIVES = 64

/** How many patterns the braces would write, repeats included; 0 when a brace has no pair. */
function braceProduct(pattern: string): number {
  const open: number[] = []
  let product = 1
  for (const char of pattern) {
    if (char === '{') {
      open.push(1)
    } else if (char === ',' && open.length > 0) {
      open[open.length - 1]++
    } else if (char === '}') {
      const options = open.pop()
      if (options === undefined) {
        return 0
      }
      product *= options
    }
  }
  return open.length === 0 ? product : 0
}

function writeOut(pattern: string): string[] {
  const open = pattern.lastIndexOf('{')
  if (open === -1) {
    return [pattern]
  }
  const close = pattern.indexOf('}', open)
  return pattern
    .slice(open + 1, close)
    .split(',')
    .flatMap((option) => writeOut(pattern.slice(0, open) + option + pattern.slice(close + 1)))
}

/** `{a,b}` written out; null when a brace has no pair or the list grows past the cap. */
export function expandBraces(pattern: string): string[] | null {
  // Counted before writing anything: repeats such as `{a,a}` must not double the work unseen.
  const product = braceProduct(pattern)
  return product === 0 || product > MAX_BRACE_ALTERNATIVES ? null : [...new Set(writeOut(pattern))]
}

// macOS may hand a file name over decomposed while orca.yaml holds it composed.
const fold = (text: string): string => text.normalize('NFC').toLowerCase()

const clean = (pattern: string): string =>
  fold(pattern)
    .replace(/^(\.?\/)+/, '')
    .replace(/(?<!\/)\/+$/, '')

/** Why a pattern could never guard what it says, or null. */
export function sensitivePathProblem(pattern: string): string | null {
  if (/[[\]\\]/.test(pattern) || pattern.startsWith('!')) {
    return '"[", "]", "\\" and "!" are not supported'
  }
  const expanded = expandBraces(pattern)
  if (expanded === null) {
    return `braces must be paired and write at most ${MAX_BRACE_ALTERNATIVES} patterns`
  }
  const empty = expanded.some((entry) =>
    clean(entry)
      .split('/')
      .some((segment) => segment === '' || segment === '.' || segment === '..')
  )
  return empty ? 'it has an empty, "." or ".." part' : null
}

// Two pointers instead of a RegExp: a branch's pattern must not be able to stall the process.
function matchesSegment(name: string, glob: string): boolean {
  let at = 0
  let inGlob = 0
  let star = -1
  let resume = 0
  while (at < name.length) {
    if (glob[inGlob] === '*') {
      star = inGlob++
      resume = at
    } else if (glob[inGlob] === '?' || glob[inGlob] === name[at]) {
      at++
      inGlob++
    } else if (star !== -1) {
      inGlob = star + 1
      at = ++resume
    } else {
      return false
    }
  }
  while (glob[inGlob] === '*') {
    inGlob++
  }
  return inGlob === glob.length
}

/** Whether the pattern consumes the path, or a folder above it. */
function matchesFromRoot(path: readonly string[], pattern: readonly string[]): boolean {
  let reached = new Set([0])
  for (const [index, glob] of pattern.entries()) {
    const next = new Set<number>()
    if (glob === '**') {
      // A trailing "**" is what is inside the folder, not the folder itself.
      const first = Math.min(...reached) + (index === pattern.length - 1 ? 1 : 0)
      for (let end = first; end <= path.length; end++) {
        next.add(end)
      }
    } else {
      for (const start of reached) {
        if (start < path.length && matchesSegment(path[start], glob)) {
          next.add(start + 1)
        }
      }
    }
    if (next.size === 0) {
      return false
    }
    reached = next
  }
  return true
}

/** Like a .gitignore entry, ignoring case: a folder covers its files, and a pattern without "/"
 *  matches at any depth. Dot files are not hidden from `*`. */
export function compileSensitivePath(pattern: string): (path: string) => boolean {
  const globs = (expandBraces(clean(pattern)) ?? []).map((entry) => entry.split('/'))
  return (path) => {
    const segments = fold(path).split('/')
    return globs.some((glob) =>
      glob.length === 1
        ? segments.some((segment) => matchesSegment(segment, glob[0]))
        : matchesFromRoot(segments, glob)
    )
  }
}

export const matchesSensitivePath = (path: string, pattern: string): boolean =>
  compileSensitivePath(pattern)(path)

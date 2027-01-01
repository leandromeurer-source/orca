export const MAX_BRACE_ALTERNATIVES = 64

/** `{a,b}` written out; null when a brace has no pair or the list grows past the cap. */
export function expandBraces(pattern: string): string[] | null {
  const open = pattern.lastIndexOf('{')
  if (open === -1) {
    return pattern.includes('}') ? null : [pattern]
  }
  const close = pattern.indexOf('}', open)
  if (close === -1) {
    return null
  }
  const expanded = new Set<string>()
  for (const option of pattern.slice(open + 1, close).split(',')) {
    const rest = expandBraces(pattern.slice(0, open) + option + pattern.slice(close + 1))
    if (rest === null) {
      return null
    }
    for (const entry of rest) {
      expanded.add(entry)
    }
    if (expanded.size > MAX_BRACE_ALTERNATIVES) {
      return null
    }
  }
  return [...expanded]
}

const clean = (pattern: string): string =>
  pattern
    .toLowerCase()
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
export function matchesSensitivePath(path: string, pattern: string): boolean {
  const segments = path.toLowerCase().split('/')
  return (expandBraces(clean(pattern)) ?? []).some((entry) => {
    const glob = entry.split('/')
    return glob.length === 1
      ? segments.some((segment) => matchesSegment(segment, glob[0]))
      : matchesFromRoot(segments, glob)
  })
}

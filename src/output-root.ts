import { lstat, mkdir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, win32 } from 'node:path'

export function insideRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Validate an optional absolute existing export root and return its canonical path. */
export async function validateOutputRoot(value: string | undefined, field = 'export_root'): Promise<string | null> {
  if (value === undefined) return null
  if (typeof value !== 'string' || value.trim() === '' || !isAbsolute(value)) {
    throw new TypeError(field + ' must be an absolute path to an existing directory')
  }
  const stat = await lstat(value)
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(field + ' must be a real directory, not a symbolic link or file')
  const root = await realpath(value)
  const canonicalStat = await lstat(root)
  if (!canonicalStat.isDirectory()) throw new Error(field + ' must be an existing directory')
  return root
}

/**
 * Resolve one .json output below a validated root. Existing or newly created
 * parents must remain inside the canonical root; a symlink escape is refused.
 */
export async function rootedOutputPath(root: string, outputPath: string): Promise<string> {
  if (typeof outputPath !== 'string' || outputPath.trim() === '') throw new TypeError('output_path must be a non-empty string')
  const requested = isAbsolute(outputPath) ? resolve(outputPath) : resolve(root, outputPath)
  if (!requested.endsWith('.json')) throw new Error('output_path must end in .json')
  if (!insideRoot(root, requested)) throw new Error('output_path must be inside export_root')
  let parent = dirname(requested)
  const missing: string[] = []
  for (;;) {
    try {
      const stat = await lstat(parent)
      if (stat.isSymbolicLink()) throw new Error('output_path parent must not be a symbolic link')
      if (!stat.isDirectory()) throw new Error('output_path parent must be a directory')
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      missing.unshift(parent)
      const next = dirname(parent)
      if (next === parent || !insideRoot(root, next)) throw new Error('output_path parent escapes export_root')
      parent = next
    }
  }
  const canonicalParent = await realpath(parent)
  if (!insideRoot(root, canonicalParent)) throw new Error('output_path parent escapes export_root through a symbolic link')
  if (missing.length > 0) await mkdir(canonicalParent === dirname(requested) ? canonicalParent : join(canonicalParent, relative(parent, dirname(requested))), { recursive: true })
  const actualParent = await realpath(dirname(requested))
  if (!insideRoot(root, actualParent)) throw new Error('output_path parent escapes export_root through a symbolic link')
  const actual = join(actualParent, basename(requested))
  try {
    const existing = await lstat(actual)
    if (existing.isSymbolicLink() || !existing.isFile()) throw new Error('output_path must be a regular file, not a symbolic link or directory')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  return actual
}

const PROJECTION_ALIASES = { workspace: '$WORKSPACE', temp: '$TMP', artifacts: '$ARTIFACTS' } as const;
const UNSAFE_PROJECTION_CHARACTER = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/;

/**
 * Project a validated output path to the same stable aliases as the POSIX
 * redaction contract without teaching the free-text redaction engine Windows
 * roots. Unknown/outside paths fail closed and never expose an absolute path.
 */
export function projectWindowsOutputPath(
  value: string,
  roots: { workspace: string; temp: string; artifacts: string },
): string {
  const rootValues = [roots.workspace, roots.temp, roots.artifacts];
  if (!win32.isAbsolute(value) || !rootValues.every((root) => win32.isAbsolute(root))) return '[REDACTED]';
  if (UNSAFE_PROJECTION_CHARACTER.test(value)) return '[REDACTED]';
  let candidate: string;
  try { candidate = win32.resolve(value); } catch { return '[REDACTED]'; }
  for (const key of ['workspace', 'temp', 'artifacts'] as const) {
    let root: string;
    try { root = win32.resolve(roots[key]); } catch { return '[REDACTED]'; }
    const rel = win32.relative(root, candidate);
    if (rel === '' || (!rel.startsWith('..') && !win32.isAbsolute(rel))) {
      const suffix = rel.split(/[\\/]+/).filter(Boolean).join('/');
      return suffix === '' ? PROJECTION_ALIASES[key] : PROJECTION_ALIASES[key] + '/' + suffix;
    }
  }
  return '[REDACTED]';
}

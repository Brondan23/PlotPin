/**
 * Pure folder-path helpers for the Campaign Chooser.
 *
 * The directory scan reports basenames only, so the chooser assembles child
 * paths and walks to parents itself. Both POSIX (`/home/gm`) and Windows
 * (`C:\Users\gm`, `\\server\share`) roots are supported.
 */

const DRIVE_ROOT = /^[A-Za-z]:[\\/]?$/;
const UNC_ROOT = /^[\\/]{2}[^\\/]+[\\/][^\\/]+/;

/** The folder above `dir`, or `null` at a filesystem root. */
export function parentDirectory(dir: string): string | null {
  const trimmed = dir.length > 1 ? dir.replace(/[\\/]+$/, '') : dir;
  if (trimmed === '' || trimmed === '/' || trimmed === '\\' || DRIVE_ROOT.test(trimmed)) {
    return null;
  }
  const uncRoot = UNC_ROOT.exec(trimmed)?.[0] ?? null;
  if (uncRoot !== null && trimmed.length === uncRoot.length) return null;

  const slash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (slash < 0) return null;
  if (slash === 0) return trimmed.slice(0, 1);

  const parent = trimmed.slice(0, slash);
  if (uncRoot !== null && parent.length < uncRoot.length) return null;
  if (/^[A-Za-z]:$/.test(parent)) {
    return `${parent}${trimmed[slash] ?? '\\'}`;
  }
  return parent;
}

/** Join a child folder name onto `dir` with the separator `dir` already uses. */
export function childDirectory(dir: string, name: string): string {
  if (dir.endsWith('/') || dir.endsWith('\\')) return `${dir}${name}`;
  const separator = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return `${dir}${separator}${name}`;
}

/**
 * Platformfüggetlen fájl-URL → útvonal átalakítás. `new URL(…).pathname` Windows-on `/C:/…` alakot ad, amelyből a
 * path.join `C:\C:\…`-t képez (F8 ENOENT, 2026-12-28). Mindig fileURLToPath (Node API), karakterlánc-levágás nélkül.
 * A `windows` paraméter csak teszteléshez: a Windows-szemantika POSIX gépen is ellenőrizhető.
 */
import { fileURLToPath } from 'node:url'
import { join, win32, posix } from 'node:path'

/** A repó gyökere a hívó modul import.meta.url-jéből (`up` = hány szinttel feljebb). */
export function repoRootFrom(metaUrl, up = 2, { windows = process.platform === 'win32' } = {}) {
  const file = fileURLToPath(metaUrl, { windows })
  const p = windows ? win32 : posix
  let dir = p.dirname(file)
  for (let i = 0; i < up; i++) dir = p.dirname(dir)
  return dir
}
export const repoPath = (metaUrl, up, ...parts) => join(repoRootFrom(metaUrl, up), ...parts)

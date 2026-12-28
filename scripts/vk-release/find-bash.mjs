/**
 * F15 – a release.sh futtatásához használt Bash determinisztikus azonosítása.
 * Gyökérok (Windows, 2026-12-28): `spawnSync('bash')` a PATH-on a WSL-indítót (C:\Windows\System32\bash.exe vagy a
 * WindowsApps-alias) is megtalálhatja; a WSL-ben nincs Windows-os `node` → `exec: node: not found`, kilépési kód 127.
 * Windows-on CSAK Git Bash fogadható el (a git saját telepítéséből), a WSL-indító elutasítva. A gyermek környezete a futó
 * Node (process.execPath) könyvtárát a PATH elejére teszi (egyetlen PATH-kulcs, a Windows kis-nagybetű-duplikáció nélkül);
 * a Git Bash a Windows-PATH-ot induláskor POSIX-alakra fordítja, így a release.sh `node`-ja ugyanaz a bináris.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { win32, posix } from 'node:path'

export const isWslLauncher = p => /\\(system32|sysnative|syswow64)\\bash\.exe$/i.test(p) || /\\windowsapps\\/i.test(p)

export function findBash({ platform = process.platform, env = process.env, exists = existsSync, gitExecPath } = {}) {
  if (platform !== 'win32') return { bash: 'bash', kind: 'posix' }
  const cands = []
  if (env.VK_BASH) cands.push(['VK_BASH', env.VK_BASH])
  const gx = gitExecPath ?? (() => { const r = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : '' })()
  if (gx) { let d = win32.normalize(gx); for (let i = 0; i < 5; i++) { d = win32.dirname(d); cands.push(['git --exec-path', win32.join(d, 'bin', 'bash.exe')]) } }
  for (const v of ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)']) if (env[v]) cands.push([v, win32.join(env[v], 'Git', 'bin', 'bash.exe')])
  if (env.LOCALAPPDATA) cands.push(['LOCALAPPDATA', win32.join(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe')])
  for (const [src, p] of cands) {
    if (isWslLauncher(p)) { if (src === 'VK_BASH') throw new Error(`VK_BASH WSL-indítóra mutat (${p}) – Git Bash szükséges`); continue }
    if (exists(p)) return { bash: p, kind: 'git-bash', source: src }
  }
  return null
}

/** Gyermekkörnyezet: a futó Node könyvtára a PATH elején, pontosan egy PATH-kulccsal. */
export function bashEnv(base = process.env, { platform = process.platform, execPath = process.execPath } = {}) {
  const P = platform === 'win32' ? win32 : posix, sep = platform === 'win32' ? ';' : ':'
  const out = {}; let path = ''
  for (const [k, v] of Object.entries(base)) { if (k.toUpperCase() === 'PATH') { path = path || (v ?? '') } else if (v !== undefined) out[k] = v }
  out.PATH = [P.dirname(execPath), path].filter(Boolean).join(sep)
  return out
}

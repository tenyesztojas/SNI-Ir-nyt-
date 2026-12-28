/**
 * F15.2 – DEP0190-mentes, shell nélküli folyamatindítás.
 *
 * Gyökérok (Windows, 2026-12-28): a korábbi változat Windows-on MINDEN parancshoz `.cmd`-t fűzött és cmd.exe-n át indított,
 * így `node` → `node.cmd` (nem létezik → cmd kilépési kód 1), `git` → `git.cmd` (szintén hibás). Új szabály:
 *   - `node`            → process.execPath, shell nélkül, argumentumtömbbel (minden platformon);
 *   - `npm` / `npx`     → Windows-on is shell nélkül: process.execPath + az npm saját CLI-szkriptje (npm-cli.js / npx-cli.js);
 *                         csak ha ez nem található, végső tartalékként egyetlen, szigorúan idézett cmd-parancssor (tömb nélkül,
 *                         így nincs DEP0190), és minden cmd-metakarakter (" % ! ^ & | < > CR LF) elutasítva;
 *   - minden más (git…) → közvetlenül, shell nélkül (a Windows CreateProcess a PATH-on megtalálja a .exe-t).
 * shell:true + argumentumtömb SOHA. Csak a hívó kódjában rögzített argumentumokra (nem felhasználói bemenet).
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { win32, posix } from 'node:path'

const SAFE = /^[A-Za-z0-9_@+=:,./\\-]+$/
export function quoteWin(a) {
  if (SAFE.test(a)) return a
  if (/["\r\n%!^&|<>]/.test(a)) throw new Error(`spawn-safe: nem biztonságos argumentum Windows-parancssorhoz: ${JSON.stringify(a)}`)
  return `"${a}"`
}

/** Az npm saját CLI-szkriptje (npm-cli.js / npx-cli.js) a futó node mellett vagy az npm_execpath alapján; null, ha nincs. */
export function resolveNpmCli(cmd, { platform = process.platform, execPath = process.execPath, env = process.env, exists = existsSync } = {}) {
  const P = platform === 'win32' ? win32 : posix
  const name = cmd === 'npx' ? 'npx-cli.js' : 'npm-cli.js'
  const cands = []
  if (env.npm_execpath && /npm-cli\.js$/i.test(env.npm_execpath)) cands.push(P.join(P.dirname(env.npm_execpath), name))
  cands.push(P.join(P.dirname(execPath), 'node_modules', 'npm', 'bin', name))           // Windows-telepítő elrendezése
  cands.push(P.join(P.dirname(execPath), '..', 'lib', 'node_modules', 'npm', 'bin', name)) // POSIX elrendezés
  return cands.find(c => exists(c)) ?? null
}

/** Visszaadja, mit indítana (teszteléshez): { file, args, shell } */
export function plan(cmd, args, platform = process.platform, deps = {}) {
  const execPath = deps.execPath ?? process.execPath
  if (cmd === 'node') return { file: execPath, args: [...args], shell: false }
  if (platform === 'win32' && (cmd === 'npm' || cmd === 'npx')) {
    const cli = resolveNpmCli(cmd, { ...deps, platform, execPath })
    if (cli) return { file: execPath, args: [cli, ...args], shell: false }
    return { file: [`${cmd}.cmd`, ...args].map(quoteWin).join(' '), args: [], shell: true }   // tartalék: tömb nélkül
  }
  return { file: cmd, args: [...args], shell: false }
}

export function spawnSyncSafe(cmd, args, opts = {}, platform = process.platform, deps = {}) {
  const { shell: _ignored, ...rest } = opts   // a hívó nem kapcsolhat shellt
  const p = plan(cmd, args, platform, deps)
  return p.shell ? spawnSync(p.file, { ...rest, shell: true }) : spawnSync(p.file, p.args, { ...rest, shell: false })
}

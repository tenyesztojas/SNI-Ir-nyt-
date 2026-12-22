/**
 * F15.2 – DEP0190-mentes folyamatindítás. Node 24-től elavult az argumentumtömb átadása `shell: true` mellett.
 * Windows alatt (npm.cmd / npx.cmd csak shellen át indul) egyetlen, idézett parancssort adunk át tömb nélkül;
 * máshol shell nélkül, tömbbel indítunk. Csak a hívó kódjában rögzített, statikus argumentumokra (nem felhasználói bemenet).
 */
import { spawnSync } from 'node:child_process'

const SAFE = /^[A-Za-z0-9_@+=:,./\\-]+$/
export function quoteWin(a) {
  if (SAFE.test(a)) return a
  if (/["\r\n%!^&|<>]/.test(a)) throw new Error(`spawn-safe: nem biztonságos argumentum Windows-parancssorhoz: ${JSON.stringify(a)}`)
  return `"${a}"`
}
/** Visszaadja, mit indítana (teszteléshez): { file, args, shell } */
export function plan(cmd, args, platform = process.platform) {
  if (platform === 'win32') return { file: [`${cmd}.cmd`, ...args].map(quoteWin).join(' '), args: [], shell: true }
  return { file: cmd, args, shell: false }
}
export function spawnSyncSafe(cmd, args, opts = {}, platform = process.platform) {
  const p = plan(cmd, args, platform)
  return p.shell ? spawnSync(p.file, { ...opts, shell: true }) : spawnSync(p.file, p.args, { ...opts, shell: false })
}

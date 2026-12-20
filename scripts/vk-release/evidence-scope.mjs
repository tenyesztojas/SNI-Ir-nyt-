#!/usr/bin/env node
/**
 * Hatókör-alapú bizonyítékkulcs: a bizonyítékot érintő útvonalak git-fa tartalmának SHA256-ja.
 * Egy commitváltás önmagában (pl. csak dokumentáció) NEM érvényteleníti a bizonyítékot; a hatókör bármely
 * fájljának változása (tesztkód, üzleti logika, fixture, migráció, lockfile, futtató) igen.
 * Nem véglegesített helyi módosítás a hatókörben → 'dirty' (soha nem egyezik).
 *   node scripts/vk-release/evidence-scope.mjs e2e      → e2e:<sha256>
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export const SCOPES = {
  e2e: ['app', 'components', 'lib', 'hooks', 'public', 'middleware.ts', 'next.config.mjs', 'tailwind.config.ts', 'postcss.config.js', 'tsconfig.json',
    'package.json', 'package-lock.json', '.gitattributes', 'scripts/e2e', 'scripts/vk-test-env', 'supabase/migrations', 'supabase/test-env', 'supabase/deploy'],
}
const git = (args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 })

export function scopeKey(name, rev = 'HEAD') {
  const paths = SCOPES[name]; if (!paths) throw new Error(`ismeretlen hatókör: ${name}`)
  if (git(['status', '--porcelain', '--', ...paths]).trim()) return `${name}:dirty`
  const tree = git(['ls-tree', '-r', rev, '--', ...paths])
  if (!tree.trim()) throw new Error('üres hatókör')
  return `${name}:${createHash('sha256').update(tree).digest('hex')}`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { console.log(scopeKey(process.argv[2] ?? 'e2e')) } catch (e) { console.error(e.message); process.exit(1) }
}

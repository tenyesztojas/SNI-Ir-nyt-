/**
 * Teszt-segéd: .ts/.tsx modulok betöltése Node-ban a Next saját SWC-fordítójával (új függőség nélkül).
 * Csak helyi komponens-render tesztekhez (node --import ./scripts/vk-test-env/render/register.mjs).
 */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const swc = require('next/dist/build/swc')
const EXT = ['.tsx', '.ts', '/index.ts', '/index.tsx']
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('.') || spec.startsWith('@/')) && !/\.(m?js|json|tsx?)$/.test(spec)) {
    const base = spec.startsWith('@/') ? new URL(spec.slice(2), new URL('../../../', import.meta.url)).href : new URL(spec, ctx.parentURL).href
    for (const e of EXT) { try { return await next(base + e, ctx) } catch {} }
  }
  if (spec.startsWith('@/')) return next(new URL(spec.slice(2), new URL('../../../', import.meta.url)).href, ctx)
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (!/\.tsx?$/.test(url) || url.includes('/node_modules/')) return next(url, ctx)
  const src = await readFile(fileURLToPath(url), 'utf8')
  const out = await swc.transform(src, { filename: fileURLToPath(url), jsc: { parser: { syntax: 'typescript', tsx: url.endsWith('.tsx') }, target: 'es2022',
    transform: { react: { runtime: 'automatic' } } }, module: { type: 'es6' }, sourceMaps: false })
  return { format: 'module', source: out.code, shortCircuit: true }
}

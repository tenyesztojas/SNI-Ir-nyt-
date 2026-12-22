#!/usr/bin/env node
/**
 * F11 – az egyszerű kompatibilitási összefoglaló (ExplainedSummary) valódi renderelése + axe (WCAG 2.1 A/AA) Chromiumban.
 *   node --import ./scripts/vk-test-env/render/register.mjs scripts/vk-test-env/render/compat-summary-render-test.mjs
 * A bemenet a VÁLTOZATLAN motor (computeCompatibility) kimenete szintetikus, nem diagnosztikus profilokra.
 * Hálózat, adatbázis nincs. Kilépés: 0 PASS, 1 FAIL.
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const React = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { default: ExplainedSummary } = await import('../../../components/vedett-karrier/compatibility/ExplainedSummary.tsx')
const { computeCompatibility } = await import('../../../lib/vedett-karrier/compatibility/engine.ts')
const { explainAll, CATEGORY_ORDER, CATEGORY_LABEL_HU } = await import('../../../lib/vedett-karrier/compatibility/explain.ts')
const { VKMM_SUB_DIMENSIONS } = await import('../../../lib/vedett-karrier/seed/vkmm-seed.ts')

let fail = 0, n = 0
const ok = (c, name, why = '') => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${c ? '' : ' – ' + why}`); if (!c) fail++ }
const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)
const rng = seed => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
const pick = (r, a) => a[Math.floor(r() * a.length)]
const empty = (code, imp) => ({ sub_dimension_code: code, importance_level: imp, is_unknown: false, user_note: null, preferred_max_value: null, acceptable_max_value: null,
  preferred_min_value: null, acceptable_min_value: null, preferred_categories_json: null, acceptable_categories_json: null, preferred_boolean: null, acceptable_boolean_json: null,
  preferred_min_frequency: null, preferred_max_frequency: null, acceptable_min_frequency: null, acceptable_max_frequency: null })
function pref(s, r) {
  const p = empty(s.code, pick(r, ['low', 'medium', 'high', 'essential']))
  if (r() < 0.1) return { ...p, is_unknown: true }
  if (s.comparison_type === 'HIGHER_IS_MORE_DEMANDING') { const a = 1 + Math.floor(r() * 5); p.preferred_max_value = a; p.acceptable_max_value = Math.min(5, a + Math.floor(r() * 3)) }
  if (s.comparison_type === 'RANGE_PREFERENCE') { [p.acceptable_min_value, p.preferred_min_value, p.preferred_max_value, p.acceptable_max_value] = [1, 2, 3, 4].map(() => 1 + Math.floor(r() * 5)).sort() }
  if (s.comparison_type === 'SET_MEMBERSHIP') { p.preferred_categories_json = [pick(r, s.categorical_options)]; p.acceptable_categories_json = s.categorical_options.filter(() => r() < 0.5) }
  if (s.comparison_type === 'BOOLEAN_PREFERENCE') { p.preferred_boolean = pick(r, [true, false]); p.acceptable_boolean_json = pick(r, [[true], [false], [true, false]]) }
  if (s.comparison_type === 'FREQUENCY_RANGE') { const o = s.frequency_options, i = Math.floor(r() * o.length); p.preferred_min_frequency = o[i]; p.preferred_max_frequency = o[i]; p.acceptable_min_frequency = o[Math.max(0, i - 1)]; p.acceptable_max_frequency = o[Math.min(o.length - 1, i + 1)] }
  return p
}
const dom = s => s.value_type === 'ordinal' ? [1, 2, 3, 4, 5] : s.value_type === 'categorical' ? s.categorical_options : s.value_type === 'boolean' ? [true, false] : s.frequency_options
const env = (s, v) => ({ id: `e-${s.code}`, job_role_id: 'jr', sub_dimension_code: s.code, data_source: 'SELF_REPORTED', employer_note: 'BELSO_MUNKALTATOI_MEGJEGYZES', public_context_note: null,
  last_reviewed_at: null, created_at: '', updated_at: '', ordinal_value: s.value_type === 'ordinal' ? v : null, categorical_value: s.value_type === 'categorical' ? v : null,
  boolean_value: s.value_type === 'boolean' ? v : null, frequency_value: s.value_type === 'frequency' ? v : null })

// szintetikus eset, amelyben mind a hat felhasználói kategória előfordul (determinisztikus keresés)
let results, seed
for (seed = 1; seed < 500; seed++) {
  const r = rng(seed)
  const prof = SUBS.filter(() => r() > 0.1).map(s => pref(s, r))
  const envs = SUBS.filter(() => r() > 0.15).map(s => env(s, pick(r, dom(s))))
  results = computeCompatibility(prof, envs, SUBS)
  const c = explainAll(results, SUBS, { source: 'employer' }).counts
  if (CATEGORY_ORDER.every(k => c[k] > 0)) break
}
ok(seed < 500, `szintetikus eset mind a 6 kategóriával (seed ${seed}, ${results.length} eredmény)`)
const html = renderToStaticMarkup(React.createElement(ExplainedSummary, { results, subDimensions: SUBS, context: { source: 'employer' }, detailHref: '/vedett-karrier/kompatibilitas/x' }))
const text = html.replace(/<[^>]+>/g, ' ')
for (const k of CATEGORY_ORDER) ok(text.includes(CATEGORY_LABEL_HU[k].title), `kategória felirata megjelenik: ${CATEGORY_LABEL_HU[k].title}`)
const counts = explainAll(results, SUBS, { source: 'employer' }).counts
ok(Object.values(counts).reduce((a, b) => a + b, 0) === results.length, 'minden motoreredmény pontosan egy kategóriába kerül')
ok(!/%|pontszám:|rangsor|\b\d+\s*\/\s*100\b/i.test(text.replace('Ez nem pontszám', '')), 'nincs százalék, pontszám vagy rangsor')
ok(!/clarify\.|STRONG_FIT|LOAD_POINT|EMPLOYER_MISSING|explanation/i.test(text), 'belső kulcs nem jelenik meg')
ok(!text.includes('BELSO_MUNKALTATOI_MEGJEGYZES'), 'munkáltatói belső megjegyzés nem szivárog (employer_note hotfix)')
ok(/Ez nem jelent rosszat/.test(text), 'az ismeretlen körülmény semleges magyarázatot kap')
const svgs = html.match(/<svg[^>]*>/g) ?? []
ok(svgs.length > 0 && svgs.every(s => /aria-hidden="true"/.test(s)), `minden piktogram dekoratív (aria-hidden), ${svgs.length} db`)
ok(/Kérdezd meg: milyen itt/.test(text), 'van rákérdező mondat a felhasználó szavaival')
const prose = [...html.matchAll(/<(p|h[23])(?:\s[^>]*)?>(.*?)<\/\1>/g)].map(m => m[2].replace(/<[^>]+>/g, ' '))
const longest = Math.max(...prose.flatMap(t => t.split(/[.!?]/)).map(s => s.trim().split(/\s+/).filter(Boolean).length))
const longestS = prose.flatMap(t => t.split(/[.!?]/)).sort((x, y) => y.trim().split(/\s+/).length - x.trim().split(/\s+/).length)[0]?.trim().slice(0, 160)
ok(longest <= 25, `rövid mondatok (leghosszabb: ${longest} szó ≤ 25)`, longestS)

const { chromium } = require('playwright')
const b = await chromium.launch(process.env.VK_CHROMIUM_PATH ? { executablePath: process.env.VK_CHROMIUM_PATH } : { channel: process.env.E2E_BROWSER_CHANNEL || undefined }); const page = await b.newPage()
await page.setContent(`<!doctype html><html lang="hu"><head><meta charset="utf-8"><title>Teszt</title></head><body><main>${html}</main></body></html>`)
await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })).violations.map(x => ({ id: x.id, impact: x.impact, n: x.nodes.length })))
await b.close()
ok(!v.some(x => x.impact === 'serious' || x.impact === 'critical'), `axe WCAG 2.1 A/AA: serious/critical nincs (${JSON.stringify(v)})`)
console.log(`\nF11 ÖSSZEFOGLALÓ RENDER + AXE: ${fail ? 'FAIL' : 'PASS'} (${n - fail}/${n})  – megjegyzés: Tailwind CSS nélkül renderelve, a kontrasztot a valódi oldal axe-mérése adja`)
process.exit(fail ? 1 : 0)

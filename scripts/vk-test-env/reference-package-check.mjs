#!/usr/bin/env node
/**
 * A v0.5 referenciacsomag OFFLINE ellenőrzése (adatbázis és hálózat nélkül) – a Windows ZIP-importáló hívja.
 *   node scripts/vk-test-env/reference-package-check.mjs [--dir=.vk-test-env/reference] [--expect-version=X.Y.Z]
 * Ellenőrzi: mindkét fájl megléte és JSON-volta; a meglévő import-séma (docs/vedett-karrier/f3/reference-import.schema.json);
 * az állomány verziója (semver; --expect-version esetén egyezés); duplikációk (család–képesség pár, család,
 * családon belüli aldimenzió, képességleírás-kód); "unknown" bejegyzés érték nélkül, "value" bejegyzés értékkel;
 * forrásmetaadatok (minden forrásnak licenc és URL; minden provenance.source_id ismert forrás).
 * Az idegen kulcsokat és az aldimenzió-tartományokat a reference-data-check.mjs ellenőrzi a helyi Docker-adatbázison.
 * Szakmai jóváhagyást NEM ad: a validációs státuszokat csak összesíti. Kilépés: 0 PASS, 1 FAIL, 3 hiányzó csomag.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { validateSchema } from './import-reference-data.mjs'

const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const dir = arg('dir') ?? process.env.VK_REFERENCE_DIR ?? '.vk-test-env/reference'
const FILES = ['vk-reference-data-v1.json', 'vk-skills-description-hu.json']
const VALUE_KEYS = ['typical_ordinal', 'typical_category', 'typical_boolean', 'typical_frequency']

export function checkPackage(data, desc, expectVersion) {
  const errors = [], info = []
  for (const e of validateSchema(data)) errors.push(`séma: ${e}`)
  if (errors.length) return { errors, info }
  const v = data.dataset.version
  info.push(`állomány: ${data.dataset.id} ${v} (létrehozva: ${data.dataset.created_at})`)
  if (expectVersion && v !== expectVersion) errors.push(`verzió: ${v} ≠ elvárt ${expectVersion}`)
  const src = new Map(data.dataset.sources.map(s => [s.source_id, s]))
  for (const s of data.dataset.sources) {
    if (!String(s.license ?? '').trim() || !String(s.url ?? '').trim()) errors.push(`forrás ${s.source_id}: licenc és URL kötelező`)
    info.push(`forrás: ${s.source_id} · ${s.name} ${s.version} · licenc: ${s.license}`)
  }
  if (src.size !== data.dataset.sources.length) errors.push('duplikált forrásazonosító')
  const prov = (p, at) => { if (!p || typeof p !== 'object') errors.push(`${at}: provenance kötelező`); else if (p.source_id && !src.has(p.source_id)) errors.push(`${at}: ismeretlen forrás ${p.source_id}`) }
  const pairs = new Set(), vs = {}
  data.job_family_skills.forEach((r, i) => {
    const k = `${r.job_family_slug}|${r.skill_code}`
    if (pairs.has(k)) errors.push(`job_family_skills[${i}]: duplikált pár ${k}`); pairs.add(k)
    prov(r.provenance, `job_family_skills[${i}]`); const s = r.provenance?.validation_status ?? 'nincs'; vs[s] = (vs[s] ?? 0) + 1
  })
  const fams = new Set(); let unknown = 0, value = 0
  data.job_family_env_profile.forEach((f, i) => {
    if (fams.has(f.job_family_slug)) errors.push(`job_family_env_profile[${i}]: duplikált család ${f.job_family_slug}`); fams.add(f.job_family_slug)
    const subs = new Set()
    f.entries.forEach((e, j) => {
      const at = `job_family_env_profile[${i}].entries[${j}]`
      if (subs.has(e.sub_dimension_code)) errors.push(`${at}: duplikált aldimenzió ${e.sub_dimension_code}`); subs.add(e.sub_dimension_code)
      const given = VALUE_KEYS.filter(k => e[k] !== undefined && e[k] !== null)
      if (e.status === 'unknown') { unknown++; if (given.length) errors.push(`${at}: "unknown" bejegyzés nem tartalmazhat értéket`) }
      else if (e.status === 'value') { value++; if (!given.length) errors.push(`${at}: "value" bejegyzésből hiányzik az érték`) }
      else errors.push(`${at}: ismeretlen státusz ${e.status}`)
      prov(e.provenance, at); const s = e.provenance?.validation_status ?? 'nincs'; vs[s] = (vs[s] ?? 0) + 1
    })
  })
  if (!Array.isArray(desc)) errors.push('vk-skills-description-hu.json: tömb kell ([{ skill_code, description_hu }])')
  else {
    const codes = new Set()
    desc.forEach((d, i) => {
      if (!d?.skill_code || !String(d.description_hu ?? '').trim()) errors.push(`leírás[${i}]: skill_code és description_hu kötelező`)
      if (codes.has(d?.skill_code)) errors.push(`leírás[${i}]: duplikált kód ${d.skill_code}`); codes.add(d?.skill_code)
    })
    info.push(`képességleírás: ${desc.length}`)
  }
  info.push(`kapcsolatok: ${pairs.size} · családok: ${fams.size} · környezeti bejegyzés: ${value} érték, ${unknown} ismeretlen`)
  info.push(`validációs státuszok (szakértői jóváhagyás NEM automatikus): ${JSON.stringify(vs)}`)
  return { errors, info }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const missing = FILES.filter(f => !existsSync(join(dir, f)))
  if (missing.length) { console.log(`BLOCKED: hiányzik a(z) ${dir} mappából: ${missing.join(', ')}`); process.exit(3) }
  let data, desc
  try { [data, desc] = FILES.map(f => JSON.parse(readFileSync(join(dir, f), 'utf8').replace(/^\uFEFF/, ''))) } catch (e) { console.log(`FAIL: érvénytelen JSON – ${e.message}`); process.exit(1) }
  const { errors, info } = checkPackage(data, desc, arg('expect-version'))
  for (const l of info) console.log(`INFO: ${l}`)
  for (const e of errors.slice(0, 40)) console.log(`FAIL: ${e}`)
  console.log(errors.length ? `FAIL: ${errors.length} hiba` : 'PASS: a referenciacsomag szerkezetileg érvényes (szakmai jóváhagyás nélkül)')
  process.exit(errors.length ? 1 : 0)
}

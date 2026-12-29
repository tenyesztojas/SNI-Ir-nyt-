#!/usr/bin/env node
/**
 * Védett Karrier – referenciaadat-import (job_family_skills, job_family_env_profile)
 *
 *   node scripts/vk-test-env/import-reference-data.mjs <adat.json>            → dry-run (csak ellenőrzés)
 *   node scripts/vk-test-env/import-reference-data.mjs <adat.json> --apply    → import egy tranzakcióban
 *   node scripts/vk-test-env/import-reference-data.mjs --skill-descriptions <leirasok.json> [--apply]
 *        → skills.description_hu frissítése képességkód szerint (tömb: [{ skill_code, description_hu }])
 *
 * Szerződés: docs/vedett-karrier/f3/reference-import.schema.json (a validátor magát a sémát értelmezi).
 * Ellenőrzés: séma, idegen kulcsok (slug/code), értéktípus és -tartomány az aldimenzió szerint, duplikációk,
 * forráskövetés (provenance kötelező; source_id a dataset.sources-ban), status "unknown" = érték nélkül.
 * Import: upsert (újrafuttatható), hibánál teljes visszagörgetés, importnapló (vk_reference_import_log).
 * Cél: csak a helyi Docker-Supabase vagy az engedélyezett Karrier tesztprojekt (_guard.mjs). Production tiltott.
 * Környezet: VK_TEST_DB_URL (+ VK_TEST_TARGET=local vagy VK_TEST_PROJECT_REF/VK_TEST_SUPABASE_URL).
 */
import { pathToFileURL } from 'node:url'   // Windows-biztos főmodul-ellenőrzés
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { assertKarrierTestTarget, need, main, GuardError } from './_guard.mjs'
import { validateMappingSection } from './reference-mapping.mjs'

const SCHEMA = JSON.parse(readFileSync(new URL('../../docs/vedett-karrier/f3/reference-import.schema.json', import.meta.url), 'utf8'))

/** A sémában használt JSON Schema-kulcsszavak minimális, függőség nélküli értelmezése. */
export function validateSchema(value, schema = SCHEMA, path = '$', errors = []) {
  if (schema.$ref) return validateSchema(value, schema.$ref.split('/').slice(1).reduce((o, k) => o[k], SCHEMA), path, errors)
  const t = Array.isArray(value) ? 'array' : value === null ? 'null' : Number.isInteger(value) ? 'integer' : typeof value
  if (schema.type) {
    const types = [].concat(schema.type)
    if (!types.includes(t) && !(t === 'integer' && types.includes('number'))) { errors.push(`${path}: típus ${t}, várt ${types.join('|')}`); return errors }
  }
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: nem megengedett érték: ${JSON.stringify(value)}`)
  if (typeof value === 'string' && schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${path}: formátum (${schema.pattern})`)
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: < ${schema.minimum}`)
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: > ${schema.maximum}`)
  }
  if (t === 'array') {
    if (schema.minItems && value.length < schema.minItems) errors.push(`${path}: legalább ${schema.minItems} elem kell`)
    if (schema.items) value.forEach((v, i) => validateSchema(v, schema.items, `${path}[${i}]`, errors))
  }
  if (t === 'object') {
    for (const k of schema.required ?? []) if (!(k in value)) errors.push(`${path}: hiányzó mező: ${k}`)
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties?.[k]) validateSchema(v, schema.properties[k], `${path}.${k}`, errors)
      else if (schema.additionalProperties === false) errors.push(`${path}: ismeretlen mező: ${k}`)
    }
  }
  return errors
}

/** Tartalmi ellenőrzés a céladatbázis kódlistái alapján. */
export function validateContent(data, ref) {
  const errors = []
  const sourceIds = new Set(data.dataset.sources.map(s => s.source_id))
  const prov = (p, path) => { if (p.source_id && !sourceIds.has(p.source_id)) errors.push(`${path}.provenance.source_id: nincs a dataset.sources-ban: ${p.source_id}`) }
  const pairs = new Set()
  data.job_family_skills.forEach((r, i) => {
    const p = `$.job_family_skills[${i}]`
    if (!ref.families.has(r.job_family_slug)) errors.push(`${p}: ismeretlen munkakörcsalád: ${r.job_family_slug}`)
    if (!ref.skills.has(r.skill_code)) errors.push(`${p}: ismeretlen képesség: ${r.skill_code}`)
    const key = `${r.job_family_slug}|${r.skill_code}`
    if (pairs.has(key)) errors.push(`${p}: duplikált kapcsolat: ${key}`)
    pairs.add(key); prov(r.provenance, p)
  })
  const fams = new Set()
  data.job_family_env_profile.forEach((f, i) => {
    const p = `$.job_family_env_profile[${i}]`
    if (!ref.families.has(f.job_family_slug)) errors.push(`${p}: ismeretlen munkakörcsalád: ${f.job_family_slug}`)
    if (fams.has(f.job_family_slug)) errors.push(`${p}: duplikált munkakörcsalád: ${f.job_family_slug}`)
    fams.add(f.job_family_slug)
    const subs = new Set()
    f.entries.forEach((e, j) => {
      const q = `${p}.entries[${j}]`
      const sub = ref.subs.get(e.sub_dimension_code)
      if (!sub) { errors.push(`${q}: ismeretlen aldimenzió: ${e.sub_dimension_code}`); return }
      if (subs.has(sub.code)) errors.push(`${q}: duplikált aldimenzió: ${sub.code}`)
      subs.add(sub.code); prov(e.provenance, q)
      const fields = { ordinal: 'typical_ordinal', categorical: 'typical_category', boolean: 'typical_boolean', frequency: 'typical_frequency' }
      const given = Object.values(fields).filter(k => e[k] !== undefined && e[k] !== null)
      if (e.status === 'unknown') {
        if (given.length) errors.push(`${q}: "unknown" bejegyzés nem tartalmazhat értéket (a hiányzó adat nem nulla)`)
        return
      }
      const want = fields[sub.value_type]
      if (given.length !== 1 || given[0] !== want) { errors.push(`${q}: ${sub.code} (${sub.value_type}) értékéhez pontosan a(z) ${want} mező kell`); return }
      const v = e[want]
      if (sub.value_type === 'ordinal' && (v < sub.ordinal_min || v > sub.ordinal_max)) errors.push(`${q}: ${v} kívül esik: ${sub.ordinal_min}–${sub.ordinal_max}`)
      if (sub.value_type === 'categorical' && !(sub.categorical_options ?? []).includes(v)) errors.push(`${q}: ismeretlen kategória: ${v}`)
      if (sub.value_type === 'frequency' && !(sub.frequency_options ?? []).includes(v)) errors.push(`${q}: ismeretlen gyakoriság: ${v}`)
    })
  })
  for (const [i, m] of (data.job_family_occupation_mapping ?? []).entries())
    if (!ref.families.has(m.job_family_slug)) errors.push(`$.job_family_occupation_mapping[${i}]: ismeretlen munkakörcsalád: ${m.job_family_slug}`)
  return errors
}

async function loadReference(client) {
  const fam = await client.query('select id, slug from public.job_families')
  const sk = await client.query('select id, code from public.skills')
  const sd = await client.query(`select code, value_type, ordinal_min, ordinal_max, categorical_options_json as categorical_options,
                                        frequency_options_json as frequency_options from public.vkmm_sub_dimensions where is_active`)
  return {
    families: new Map(fam.rows.map(r => [r.slug, r.id])),
    skills: new Map(sk.rows.map(r => [r.code, r.id])),
    subs: new Map(sd.rows.map(r => [r.code, r])),
  }
}

export async function runImport({ file, apply, client, failAfterSkills = false }) {
  const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')   // Windows-szerkesztő BOM-ja nem érvénytelenít
  let data
  try { data = JSON.parse(raw) } catch (e) { return { ok: false, errors: [`Érvénytelen JSON: ${e.message}`] } }
  const schemaErrors = validateSchema(data)
  if (schemaErrors.length) return { ok: false, errors: schemaErrors }
  // F8 megfeleltetés-szakasz (opcionális): tartalmi sémakapu; adatbázisba nem íródik (csak forráskövetés / validációs tétel)
  const mappingErrors = validateMappingSection(data)
  if (mappingErrors.length) return { ok: false, errors: mappingErrors }
  const ref = await loadReference(client)
  const errors = validateContent(data, ref)
  if (errors.length) return { ok: false, errors }
  const counts = { job_family_skills: data.job_family_skills.length, job_family_env_profile: data.job_family_env_profile.length,
                   env_entries: data.job_family_env_profile.reduce((n, f) => n + f.entries.length, 0) }
  if (!apply) return { ok: true, dryRun: true, counts }
  const { id: dsId, version: dsVer } = data.dataset
  await client.query('BEGIN')
  try {
    for (const r of data.job_family_skills) {
      await client.query(`insert into public.job_family_skills (job_family_id, skill_id, relevance, provenance, validation_status, dataset_id, dataset_version)
        values ($1,$2,$3,$4,$5,$6,$7) on conflict (job_family_id, skill_id) do update set relevance = excluded.relevance,
        provenance = excluded.provenance, validation_status = excluded.validation_status, dataset_id = excluded.dataset_id, dataset_version = excluded.dataset_version`,
        [ref.families.get(r.job_family_slug), ref.skills.get(r.skill_code), r.relevance, r.provenance, r.provenance.validation_status, dsId, dsVer])
    }
    if (failAfterSkills) throw new Error('szimulált hiba (teszt)')
    for (const f of data.job_family_env_profile) {
      await client.query(`insert into public.job_family_env_profile (job_family_id, profile_entries, notes_hu, dataset_id, dataset_version)
        values ($1,$2,$3,$4,$5) on conflict (job_family_id) do update set profile_entries = excluded.profile_entries,
        notes_hu = excluded.notes_hu, dataset_id = excluded.dataset_id, dataset_version = excluded.dataset_version, updated_at = now()`,
        [ref.families.get(f.job_family_slug), JSON.stringify(f.entries), f.notes_hu ?? null, dsId, dsVer])
    }
    await client.query(`insert into public.vk_reference_import_log (dataset_id, dataset_version, file_sha256, methodology_ref, sources, counts)
      values ($1,$2,$3,$4,$5,$6) on conflict do nothing`,
      [dsId, dsVer, createHash('sha256').update(raw).digest('hex'), data.dataset.methodology_ref, JSON.stringify(data.dataset.sources), counts])
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK')
    return { ok: false, errors: [`Import visszagörgetve: ${e.message}`] }
  }
  return { ok: true, dryRun: false, counts }
}

/** Képességleírások: csak meglévő kód, egyedi, nem üres (≤ 500 karakter); egy tranzakció, csak description_hu. */
export async function runSkillDescriptionImport({ file, apply, client }) {
  let data
  try { data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch (e) { return { ok: false, errors: [`Érvénytelen JSON: ${e.message}`] } }
  if (!Array.isArray(data)) return { ok: false, errors: ['A leírásfájl tömb kell legyen: [{ skill_code, description_hu }]'] }
  const codes = new Set((await client.query('select code from public.skills')).rows.map(r => r.code))
  const errors = [], seen = new Set()
  data.forEach((d, i) => {
    const p = `$[${i}]`
    if (!d || typeof d !== 'object' || Object.keys(d).some(k => !['skill_code', 'description_hu'].includes(k))) errors.push(`${p}: csak skill_code és description_hu megengedett`)
    if (!codes.has(d?.skill_code)) errors.push(`${p}: ismeretlen képességkód: ${d?.skill_code}`)
    if (seen.has(d?.skill_code)) errors.push(`${p}: duplikált képességkód: ${d?.skill_code}`)
    seen.add(d?.skill_code)
    if (typeof d?.description_hu !== 'string' || !d.description_hu.trim() || d.description_hu.length > 500) errors.push(`${p}: a leírás 1–500 karakteres szöveg legyen`)
  })
  if (errors.length) return { ok: false, errors }
  if (!apply) return { ok: true, dryRun: true, counts: { skill_descriptions: data.length } }
  await client.query('BEGIN')
  try {
    for (const d of data) await client.query('update public.skills set description_hu = $2 where code = $1', [d.skill_code, d.description_hu.trim()])
    await client.query('COMMIT')
  } catch (e) { await client.query('ROLLBACK'); return { ok: false, errors: [`Import visszagörgetve: ${e.message}`] } }
  return { ok: true, dryRun: false, counts: { skill_descriptions: data.length } }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main(async () => {
    const file = process.argv.slice(2).find(a => !a.startsWith('--'))
    if (!file) throw new GuardError('Használat: import-reference-data.mjs [--skill-descriptions] <fájl.json> [--apply]')
    const descMode = process.argv.includes('--skill-descriptions')
    const dbUrl = need(process.env, 'VK_TEST_DB_URL')
    const urls = process.env.VK_TEST_TARGET === 'local' ? [dbUrl] : [dbUrl, need(process.env, 'VK_TEST_SUPABASE_URL')]
    assertKarrierTestTarget({ env: process.env, urls })
    const pg = (await import('pg')).default
    const client = new pg.Client({ connectionString: dbUrl, ssl: process.env.VK_TEST_TARGET === 'local' ? false : { rejectUnauthorized: true } })
    await client.connect()
    try {
      const apply = process.argv.includes('--apply')
      const r = descMode ? await runSkillDescriptionImport({ file, apply, client }) : await runImport({ file, apply, client })
      if (!r.ok) { r.errors.slice(0, 50).forEach(e => console.log(`HIBA: ${e}`)); console.log(`${r.errors.length} hiba – semmi nem módosult.`); process.exitCode = 1; return }
      console.log(`${r.dryRun ? 'Dry-run rendben (semmi nem módosult)' : 'Import kész'}: ${JSON.stringify(r.counts)}`)
    } finally { await client.end() }
  })
}

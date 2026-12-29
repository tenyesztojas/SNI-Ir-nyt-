#!/usr/bin/env node
/**
 * F9 – validációs csomag betöltése (vk_validation_batches + vk_validation_items) a v0.6 pipeline kimenetéből.
 *   node scripts/vk-test-env/validation-batch-import.mjs --package=<vk-reference-data-vX.json> --code=<csomagkód> --title="…" [--apply]
 * Alapból dry-run. A tételazonosító és a sor-ellenőrző PONTOSAN egyezik az offline szakértői CSV-vel (validationRows),
 * így az online és az offline döntések ugyanarra a tételre mutatnak. Csak helyi Docker-Supabase vagy a Karrier
 * tesztprojekt (_guard.mjs); production TILOS. Ismétlés: azonos csomagkód → STOP (nincs csendes felülírás).
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { sha256, validationRows } from './reference-pipeline-v06.mjs'
import { reviewSourceValue, mappingIndex } from './reference-mapping.mjs'

export function itemsFromPackage(data, subDims, classify) {
  const [head, ...rows] = validationRows(data, subDims, classify)
  const ix = Object.fromEntries(head.map((h, i) => [h, i]))
  const envBy = new Map(), skillBy = new Map(), mi = mappingIndex(data)   // F8: fő jelölt + alternatívák a forrásérték mellett
  for (const f of data.job_family_env_profile) for (const e of f.entries) envBy.set(`${f.job_family_slug}|${e.sub_dimension_code}`, e)
  for (const r of data.job_family_skills) skillBy.set(`${r.job_family_slug}|${r.skill_code}`, r)
  return rows.map(r => {
    const env = r[ix.tipus] === 'kornyezet'
    const src = env ? envBy.get(`${r[ix.munkakorcsalad]}|${r[ix.aldimenzio]}`) : skillBy.get(`${r[ix.munkakorcsalad]}|${r[ix.aldimenzio]}`)
    const p = src.provenance ?? {}
    const value = env ? (src.status === 'value' ? (src.typical_ordinal ?? src.typical_category ?? src.typical_boolean ?? src.typical_frequency) : null) : src.relevance
    return { item_key: r[ix.sor_id], item_type: env ? 'environment' : 'skill', job_family_slug: r[ix.munkakorcsalad],
      sub_dimension_code: env ? r[ix.aldimenzio] : null, skill_code: env ? null : r[ix.aldimenzio],
      proposed_value: value === null || value === undefined ? null : JSON.stringify(value), data_status: env ? src.status : 'value',
      provenance_kind: p.kind ?? 'unknown', source_id: p.source_id ?? null, source_element: p.source_element ?? null,
      source_value: (sv => sv === undefined ? null : JSON.stringify(sv))(reviewSourceValue(p.source_value, mi.get(r[ix.munkakorcsalad]))), transformation: p.transformation ?? null,
      uncertainty: p.uncertainty ?? null, method_category: env && r[ix.v06_kategoria] ? Number(r[ix.v06_kategoria]) : null,
      notes: p.notes ?? null, row_checksum: r[ix.sor_ellenorzo] }
  })
}

async function main() {
  const arg = n => process.argv.find(a => a.startsWith(`--${n}=`))?.slice(n.length + 3)
  const { assertKarrierTestTarget, need } = await import('./_guard.mjs')
  const dbUrl = need(process.env, 'VK_TEST_DB_URL'); assertKarrierTestTarget({ env: process.env, urls: [dbUrl] })
  const file = arg('package'), code = arg('code'), title = arg('title'), apply = process.argv.includes('--apply')
  if (!file || !code || !title) { console.error('--package= --code= --title= kötelező'); process.exit(2) }
  const buf = readFileSync(file); const data = JSON.parse(buf.toString('utf8'))
  const methodology = JSON.parse(readFileSync(new URL('../../docs/vedett-karrier/reference/v06-methodology.json', import.meta.url), 'utf8'))
  const mapping = JSON.parse(readFileSync(new URL('../../docs/vedett-karrier/reference/v06-source-mapping.json', import.meta.url), 'utf8'))
  const { VKMM_SUB_DIMENSIONS } = await import(new URL('../../lib/vedett-karrier/seed/vkmm-seed.ts', import.meta.url).href)
  const classify = c => methodology.sub_dimensions[c]?.cat ?? ({ 1: 1, 2: 3, 3: 3, 4: 4 })[mapping.sub_dimensions[c]?.cat]
  const items = itemsFromPackage(data, VKMM_SUB_DIMENSIONS, classify)
  console.log(`csomag: ${data.dataset.id} ${data.dataset.version} · sha256 ${sha256(buf)} · ${items.length} tétel`)
  if (!apply) { console.log('DRY-RUN – semmi nem íródott (--apply)'); return }
  const pg = (await import('pg')).default; const db = new pg.Client({ connectionString: dbUrl }); await db.connect()
  try {
    await db.query('begin')
    const b = (await db.query(`insert into vk_validation_batches (code, title_hu, dataset_id, dataset_version, package_sha256) values ($1,$2,$3,$4,$5) returning id`,
      [code, title, data.dataset.id, data.dataset.version, sha256(buf)])).rows[0].id
    for (const it of items) {
      const k = Object.keys(it)
      await db.query(`insert into vk_validation_items (batch_id, ${k.join(',')}) values ($1, ${k.map((_, i) => `$${i + 2}`).join(',')})`, [b, ...Object.values(it)])
    }
    await db.query(`insert into vk_validation_events (event_type, batch_id, detail) values ('batch_created', $1, $2)`, [b, JSON.stringify({ items: items.length, package_sha256: sha256(buf) })])
    await db.query('commit'); console.log(`BETÖLTVE: ${code} (${items.length} tétel)`)
  } catch (e) { await db.query('rollback').catch(() => {}); console.error(`STOP: ${e.message}`); process.exitCode = 1 } finally { await db.end() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()

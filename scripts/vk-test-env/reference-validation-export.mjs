#!/usr/bin/env node
/**
 * Referenciacsomag → szakértői validációs export (CSV, UTF-8 BOM, Excel-barát). Csak olvas, adatbázist nem érint.
 *   node scripts/vk-test-env/reference-validation-export.mjs [--dir=.vk-test-env/reference] [--out=<fájl>]
 * Bemenet: vk-reference-data-v1.json (a csomag nincs a repóban). Kimenet alapból a gitignore-olt mappába.
 * Oszlopok külön tartják: forrás, érték, bizonytalanság (status/provenance) és jóváhagyási státusz.
 * A jóváhagyási státusz MINDIG „NEM VALIDÁLT”: az export nem minősít, nem súlyoz, nem rangsorol.
 * Ismeretlen = üres érték (nem nulla, nem alkalmatlanság).
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const VALUE_FIELDS = ['typical_ordinal', 'typical_category', 'typical_boolean', 'typical_frequency']
export const APPROVAL = 'NEM VALIDÁLT – szakértői döntés szükséges'
const csv = v => { const s = v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }

export function buildRows(data) {
  const src = new Map((data.dataset?.sources ?? []).map(s => [s.source_id, s]))
  const head = ['tipus', 'munkakorcsalad', 'elem', 'ertek', 'adat_statusz', 'forras_id', 'forras_megnevezes', 'forras_licenc', 'bizonytalansag_es_eredet', 'jovahagyasi_statusz', 'szakertoi_megjegyzes']
  const rows = [head]
  const restProv = p => { if (!p) return ''; const { source_id, ...rest } = p; return Object.keys(rest).length ? rest : '' }
  for (const r of data.job_family_skills ?? []) {
    const s = src.get(r.provenance?.source_id)
    rows.push(['kepesseg_kapcsolat', r.job_family_slug, r.skill_code, '', r.status ?? 'előzetes', r.provenance?.source_id ?? '', s?.title ?? s?.name ?? '', s?.license ?? s?.licence ?? '', restProv(r.provenance), APPROVAL, ''])
  }
  for (const f of data.job_family_env_profile ?? []) for (const e of f.entries ?? []) {
    const s = src.get(e.provenance?.source_id)
    const val = e.status === 'unknown' ? '' : VALUE_FIELDS.map(k => e[k]).find(v => v !== undefined && v !== null)
    rows.push(['kornyezeti_bejegyzes', f.job_family_slug, e.sub_dimension_code, val ?? '', e.status ?? '', e.provenance?.source_id ?? '', s?.title ?? s?.name ?? '', s?.license ?? s?.licence ?? '', restProv(e.provenance), APPROVAL, ''])
  }
  return rows
}

export const toCsv = rows => '\uFEFF' + rows.map(r => r.map(csv).join(';')).join('\r\n') + '\r\n'

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=')
  const dir = arg('dir') ?? process.env.VK_REFERENCE_DIR ?? '.vk-test-env/reference'
  const file = join(dir, 'vk-reference-data-v1.json')
  if (!existsSync(file)) { console.log(`BLOCKED: hiányzik: ${file} (helyettesítő adatot nem gyártunk)`); process.exit(3) }
  const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const rows = buildRows(data)
  const out = arg('out') ?? join(dir, `szakertoi-validacio-${data.dataset?.id ?? 'dataset'}-${data.dataset?.version ?? ''}.csv`)
  writeFileSync(out, toCsv(rows))
  const env = rows.filter(r => r[0] === 'kornyezeti_bejegyzes')
  console.log(`OK: ${out} · képességkapcsolat ${rows.filter(r => r[0] === 'kepesseg_kapcsolat').length} · környezeti ${env.length} (ismeretlen ${env.filter(r => r[4] === 'unknown').length}) · státusz: ${APPROVAL}`)
}

/**
 * F8 – munkakörcsalád → foglalkozás megfeleltetés (fő jelölt + RANGSOR NÉLKÜLI alternatív jelöltek) és licencszűrés.
 * Tiszta függvények, adatbázist és hálózatot nem használnak. A reference-pipeline-v06.mjs és a validációs export használja.
 *
 * Megfeleltetés-fájl (crosswalk-v06.json, a tulajdonos/szakértő állítja elő – a repóban NINCS valódi példány):
 *   { "crosswalk_version": "…", "sources": [{ "source_id": "…", "license": "…" }],
 *     "families": {
 *       "<slug>": ["43-9061.00", …],                                  ← régi alak: csak fő O*NET-SOC jelölt(ek)
 *       "<slug>": { "primary": { "onet_soc": ["…"], "isco08": ["4110"] },
 *                   "uncertainty": "low|medium|high", "rationale_hu": "…",
 *                   "alternatives_status": "assessed|not_assessed",
 *                   "alternatives": [{ "system": "onet_soc|isco08", "code": "…", "rationale_hu": "…", "uncertainty": "…", "source_id"?: "…" }] } } }
 * Az alternatívák NEM rangsoroltak: a kimenetben rendszer+kód szerint (kanonikusan) rendezve; rangsor-, pontszám-, súly- vagy
 * prioritásmező a sémakapun elakad. Az értékek levezetéséhez KIZÁRÓLAG a fő O*NET-SOC jelölt(ek) használhatók – alternatíva
 * soha nem módosít értéket és nem választ automatikusan.
 * Licenc: a KSH-hoz kötött (FEOR-08) vagy korlátozott / ismeretlen licencű forrásból származó mező vagy nyers érték nem
 * kerül a kimenetbe (csak a forrás metaadata és a kihagyás ténye/darabszáma).
 */

export class MappingError extends Error { constructor(code, msg, errors = []) { super(`${code}: ${msg}`); this.code = code; this.errors = errors } }

export const MAPPING_SYSTEMS = { onet_soc: /^\d{2}-\d{4}\.\d{2}$/, isco08: /^\d{1,4}$/ }
/** Ismert, de licenc miatt a kimenetből kizárt rendszer (KSH FEOR-08 – a KSH felhasználási feltételei szerint). */
export const RESTRICTED_SYSTEMS = { feor08: 'KSH FEOR-08 (korlátozott felhasználás)' }
export const UNCERTAINTY = ['low', 'medium', 'high']
export const ALT_STATUS = ['assessed', 'not_assessed']
const RANK_KEYS = ['rank', 'ranking', 'score', 'weight', 'priority', 'order', 'preferred', 'best', 'probability', 'confidence_score']
const FAMILY_KEYS = ['primary', 'uncertainty', 'rationale_hu', 'alternatives_status', 'alternatives', 'source_id']
const PRIMARY_KEYS = ['onet_soc', 'isco08', 'feor08']
const ALT_KEYS = ['system', 'code', 'rationale_hu', 'uncertainty', 'source_id', 'title']

// ─── licenc ────────────────────────────────────────────────────────────────────────────────────────────────────
/** Licencjelölés → osztály. A korlátozott minta előbb fut (a „KSH … CC BY” jellegű vegyes jelölés is korlátozott). */
export function classifyLicense(license, sourceId = '') {
  const s = String(license ?? '').trim(), id = String(sourceId ?? '')
  if (!s) return 'missing'
  if (/^synthetic$/i.test(id) || /szintetikus|synthetic/i.test(s)) return 'synthetic'
  if (/^(ksh|feor)/i.test(id) || /\bKSH\b|korlátozott|restricted|nem terjeszthető|all rights reserved|proprietary|felhasználási feltétel/i.test(s)) return 'restricted'
  if (/CC[ -]?BY|CC0|public domain|közkincs|\bEUPL\b|\bOGL\b|open government/i.test(s)) return 'open'
  if (/saját|belső|internal|own work/i.test(s)) return 'internal'
  return 'unknown'
}
/** A nyers forrásérték / megfeleltetés-mező csak nyílt, belső vagy szintetikus forrásból mehet a kimenetbe. */
export const licenseAllowsRaw = cls => ['open', 'internal', 'synthetic'].includes(cls)
export function licenseIndex(...sourceLists) {
  const m = new Map()
  for (const list of sourceLists) for (const s of list ?? []) if (s?.source_id) m.set(s.source_id, classifyLicense(s.license ?? s.licence, s.source_id))
  return m
}

// ─── megfeleltetés: normalizálás + sémakapu ─────────────────────────────────────────────────────────────────────
const nonEmpty = v => typeof v === 'string' && v.trim().length >= 5
const altKey = a => `${a.system}|${a.code}`
export const sortAlternatives = alts => [...alts].sort((a, b) => altKey(a).localeCompare(altKey(b)))

/**
 * Nyers megfeleltetés (fájl `families` objektuma vagy a v0.5-ből levezetett { slug: [kódok] }) → normalizált alak.
 * Hibák gyűjtve; bármely hiba → MappingError('CROSSWALK_SCHEMA') a teljes listával (hibás megfeleltetés nem fut tovább).
 */
export function normalizeCrosswalk(families, { basis = 'crosswalk_file', sources = [] } = {}) {
  const errors = [], out = {}, filtered = { restricted_alternatives: 0, restricted_primary_fields: 0 }
  const lic = licenseIndex(sources)
  if (!families || typeof families !== 'object' || Array.isArray(families)) throw new MappingError('CROSSWALK_SCHEMA', 'a „families” objektum kötelező', ['$.families: objektum kell'])
  for (const slug of Object.keys(families).sort()) {
    const v = families[slug], p = `$.families.${slug}`
    if (Array.isArray(v)) {   // régi alak: csak fő O*NET-SOC jelölt(ek), alternatívák nem értékeltek
      const bad = v.filter(c => !MAPPING_SYSTEMS.onet_soc.test(c)); if (bad.length) errors.push(`${p}: érvénytelen O*NET-SOC kód: ${bad.join(', ')}`)
      out[slug] = { primary: { onet_soc: [...new Set(v)].sort(), isco08: [] }, uncertainty: 'high',
        rationale_hu: basis === 'v05_source_occupation_codes'
          ? 'A v0.5 csomag forráskövetéséből (source_occupation_codes) átvett foglalkozáskódok; szakértői megfeleltetés még nem történt.'
          : 'Megfeleltetés-fájlból, indoklás és bizonytalansági besorolás nélkül (régi alak) – szakértői megfeleltetés szükséges.',
        alternatives_status: 'not_assessed', alternatives: [], basis }
      continue
    }
    if (!v || typeof v !== 'object') { errors.push(`${p}: tömb vagy objektum kell`); continue }
    for (const k of Object.keys(v)) {
      if (RANK_KEYS.includes(k)) errors.push(`${p}.${k}: rangsor/pontszám/súly nem megengedett (az alternatívák rangsor nélküliek)`)
      else if (!FAMILY_KEYS.includes(k)) errors.push(`${p}: ismeretlen mező: ${k}`)
    }
    const pr = v.primary
    if (!pr || typeof pr !== 'object' || Array.isArray(pr)) { errors.push(`${p}.primary: objektum kell ({ onet_soc, isco08 })`); continue }
    for (const k of Object.keys(pr)) if (!PRIMARY_KEYS.includes(k)) errors.push(`${p}.primary: ismeretlen mező: ${k}`)
    const primary = {}
    for (const sys of Object.keys(MAPPING_SYSTEMS)) {
      const codes = pr[sys] ?? []
      if (!Array.isArray(codes)) { errors.push(`${p}.primary.${sys}: tömb kell`); primary[sys] = []; continue }
      const bad = codes.filter(c => typeof c !== 'string' || !MAPPING_SYSTEMS[sys].test(c)); if (bad.length) errors.push(`${p}.primary.${sys}: érvénytelen kód: ${bad.join(', ')}`)
      primary[sys] = [...new Set(codes)].sort()
    }
    if (pr.feor08 !== undefined) filtered.restricted_primary_fields++   // KSH-hoz kötött mező: nem kerül a kimenetbe
    if (!primary.onet_soc.length && !primary.isco08.length) errors.push(`${p}.primary: legalább egy O*NET-SOC vagy ISCO-08 fő jelölt kell`)
    if (!UNCERTAINTY.includes(v.uncertainty)) errors.push(`${p}.uncertainty: low | medium | high kell`)
    if (!nonEmpty(v.rationale_hu)) errors.push(`${p}.rationale_hu: indoklás kötelező (legalább 5 karakter)`)
    const alts = v.alternatives ?? []
    if (!Array.isArray(alts)) { errors.push(`${p}.alternatives: tömb kell`); continue }
    const status = v.alternatives_status ?? (alts.length ? 'assessed' : 'not_assessed')
    if (!ALT_STATUS.includes(status)) errors.push(`${p}.alternatives_status: assessed | not_assessed`)
    if (status === 'not_assessed' && alts.length) errors.push(`${p}: not_assessed állapotban nem lehet alternatív jelölt`)
    const seen = new Set(), primaryKeys = new Set(Object.entries(primary).flatMap(([s, cs]) => cs.map(c => `${s}|${c}`))), kept = []
    alts.forEach((a, i) => {
      const q = `${p}.alternatives[${i}]`
      if (!a || typeof a !== 'object' || Array.isArray(a)) { errors.push(`${q}: objektum kell`); return }
      for (const k of Object.keys(a)) {
        if (RANK_KEYS.includes(k)) errors.push(`${q}.${k}: rangsor/pontszám/súly nem megengedett (az alternatívák rangsor nélküliek)`)
        else if (!ALT_KEYS.includes(k)) errors.push(`${q}: ismeretlen mező: ${k}`)
      }
      if (RESTRICTED_SYSTEMS[a.system]) { filtered.restricted_alternatives++; return }
      if (a.source_id && !licenseAllowsRaw(lic.get(a.source_id) ?? 'unknown')) { filtered.restricted_alternatives++; return }
      if (!MAPPING_SYSTEMS[a.system]) { errors.push(`${q}.system: onet_soc | isco08 (kapott: ${a.system})`); return }
      if (typeof a.code !== 'string' || !MAPPING_SYSTEMS[a.system].test(a.code)) errors.push(`${q}.code: érvénytelen ${a.system} kód: ${a.code}`)
      if (!nonEmpty(a.rationale_hu)) errors.push(`${q}.rationale_hu: indoklás kötelező (legalább 5 karakter)`)
      if (!UNCERTAINTY.includes(a.uncertainty)) errors.push(`${q}.uncertainty: low | medium | high kell`)
      const k = altKey(a)
      if (primaryKeys.has(k)) errors.push(`${q}: a fő jelölt nem lehet egyben alternatíva (${k})`)
      if (seen.has(k)) errors.push(`${q}: ismétlődő alternatíva (${k})`)
      seen.add(k)
      kept.push({ system: a.system, code: a.code, rationale_hu: a.rationale_hu.trim(), uncertainty: a.uncertainty })
    })
    out[slug] = { primary, uncertainty: v.uncertainty, rationale_hu: typeof v.rationale_hu === 'string' ? v.rationale_hu.trim() : '', alternatives_status: status, alternatives: sortAlternatives(kept), basis }
  }
  if (errors.length) throw new MappingError('CROSSWALK_SCHEMA', `a megfeleltetés hibás (${errors.length} hiba): ${errors.slice(0, 5).join('; ')}`, errors)
  return { families: out, filtered }
}

/** A csomag megfeleltetés-szakasza: minden bázis-családhoz pontosan egy bejegyzés (hiányzó → no_crosswalk, nem kitalált). */
export function mappingSection(familySlugs, normalized) {
  return [...new Set(familySlugs)].sort().map(slug => {
    const m = normalized[slug]
    if (!m) return { job_family_slug: slug, basis: 'no_crosswalk', primary: { isco08: [], onet_soc: [] }, primary_uncertainty: 'high',
      primary_rationale_hu: 'Nincs foglalkozás-megfeleltetés ehhez a munkakörcsaládhoz; szakértői megfeleltetés szükséges.', alternatives_status: 'not_assessed', alternatives: [] }
    return { job_family_slug: slug, basis: m.basis, primary: { isco08: m.primary.isco08, onet_soc: m.primary.onet_soc }, primary_uncertainty: m.uncertainty,
      primary_rationale_hu: m.rationale_hu, alternatives_status: m.alternatives_status, alternatives: sortAlternatives(m.alternatives) }
  })
}

/**
 * Tartalmi sémakapu a csomag `job_family_occupation_mapping` szakaszára (a JSON-sémán túl). Üres tömb = rendben.
 * Hiányzó szakasz (régebbi csomag) rendben van; ha van, minden env-profil-családhoz pontosan egy bejegyzés kell.
 */
export function validateMappingSection(data) {
  const errors = [], sec = data.job_family_occupation_mapping
  if (sec === undefined) return errors
  if (!Array.isArray(sec)) return ['$.job_family_occupation_mapping: tömb kell']
  const seen = new Set()
  sec.forEach((m, i) => {
    const p = `$.job_family_occupation_mapping[${i}]`
    if (seen.has(m.job_family_slug)) errors.push(`${p}: duplikált munkakörcsalád: ${m.job_family_slug}`)
    seen.add(m.job_family_slug)
    const prim = Object.entries(m.primary ?? {}).flatMap(([s, cs]) => (cs ?? []).map(c => `${s}|${c}`))
    for (const [s, cs] of Object.entries(m.primary ?? {})) for (const c of cs ?? []) if (!MAPPING_SYSTEMS[s]?.test(c)) errors.push(`${p}.primary.${s}: érvénytelen kód: ${c}`)
    if ((m.basis === 'no_crosswalk') !== (prim.length === 0)) errors.push(`${p}: no_crosswalk ⇔ üres fő jelölt`)
    if (m.alternatives_status === 'not_assessed' && (m.alternatives ?? []).length) errors.push(`${p}: not_assessed állapotban nem lehet alternatív jelölt`)
    const keys = (m.alternatives ?? []).map(altKey)
    if (keys.join('\n') !== [...keys].sort((a, b) => a.localeCompare(b)).join('\n')) errors.push(`${p}.alternatives: a sorrend nem kanonikus (rendszer+kód) – sorrenddel sem fejezhető ki preferencia`)
    if (new Set(keys).size !== keys.length) errors.push(`${p}.alternatives: ismétlődő alternatíva`)
    ;(m.alternatives ?? []).forEach((a, j) => {
      if (!MAPPING_SYSTEMS[a.system]?.test(a.code)) errors.push(`${p}.alternatives[${j}]: érvénytelen ${a.system} kód: ${a.code}`)
      if (prim.includes(altKey(a))) errors.push(`${p}.alternatives[${j}]: a fő jelölt nem lehet egyben alternatíva`)
    })
  })
  for (const f of data.job_family_env_profile ?? []) if (!seen.has(f.job_family_slug)) errors.push(`$.job_family_occupation_mapping: hiányzik a(z) ${f.job_family_slug} család megfeleltetése`)
  return errors
}

// ─── szakértői felület: a forrásérték mellé a megfeleltetés (fő jelölt + alternatívák) ───────────────────────────
const UNC_HU = { low: 'alacsony', medium: 'közepes', high: 'magas' }
const BASIS_HU = { crosswalk_file: 'megfeleltetés-fájl', v05_source_occupation_codes: 'v0.5 forráskövetés', no_crosswalk: 'nincs megfeleltetés' }
export const mappingIndex = data => new Map((data.job_family_occupation_mapping ?? []).map(m => [m.job_family_slug, m]))
/**
 * A validációs tétel „Eredeti forrásérték” mezője: megfeleltetés nélkül VÁLTOZATLAN (régi csomagok sor-ellenőrzője is
 * változatlan); megfeleltetéssel { forrasertek, megfeleltetes } – a meglévő F9 megjelenítés JSON-ként mutatja.
 */
export function reviewSourceValue(sourceValue, mapping) {
  if (!mapping) return sourceValue
  return {
    forrasertek: sourceValue === undefined ? null : sourceValue,
    megfeleltetes: {
      alap: BASIS_HU[mapping.basis] ?? mapping.basis,
      fo_jelolt: { isco08: mapping.primary?.isco08 ?? [], onet_soc: mapping.primary?.onet_soc ?? [] },
      fo_jelolt_bizonytalansag: UNC_HU[mapping.primary_uncertainty] ?? mapping.primary_uncertainty,
      fo_jelolt_indoklas: mapping.primary_rationale_hu,
      alternativak_allapota: mapping.alternatives_status === 'assessed' ? 'értékelve' : 'nem értékelt',
      alternativ_jeloltek: (mapping.alternatives ?? []).map(a => ({ rendszer: a.system, kod: a.code, indoklas: a.rationale_hu, bizonytalansag: UNC_HU[a.uncertainty] ?? a.uncertainty })),
      sorrend: 'rendszer és kód szerinti – nem preferencia, nem kiválasztás',
    },
  }
}

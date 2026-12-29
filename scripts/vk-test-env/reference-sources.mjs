/**
 * F8 – végső forrásfeloldás a v0.6 pipeline előtt (a runner F8-lépése a reference-pipeline-v06.mjs --resolve-sources
 * belépési ponton hívja; a normál pipeline-futás is ezzel kezd). Csak olvas: adatbázist, hálózatot nem használ.
 * Ellenőrzi: létezés, olvashatóság, SHA256 (forráskövetés / elvárt manifest), O*NET-verzió és -provenance, licencjelölés,
 * v0.5-séma, megfeleltetés-séma. Eredmény: READY (0) · BLOCKED (3, hiányzó vagy tulajdonos által pótolandó bemenet) ·
 * FAIL (1, sérült / eltérő hash). Hamis PASS nincs: amit nem lehet igazolni, az nem READY.
 * A jelentés útvonalat nem tartalmaz a determinisztikus kimenetben (csak fájlnév + hash); a konzolon a teljes út látszik.
 */
import { readFileSync, existsSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, basename, dirname } from 'node:path'
import { classifyLicense, normalizeCrosswalk, MappingError } from './reference-mapping.mjs'

const sha256 = b => createHash('sha256').update(b).digest('hex')
const ONET_HOST = /^https:\/\/(www\.)?onetcenter\.org\//
export const RESOLVE_EXIT = { READY: 0, BLOCKED: 3, FAIL: 1 }

/** ZIP központi könyvtár fájlnevei (a fetch-onet.mjs-sel azonos, függőség nélküli olvasó). */
async function zipNames(buf) { const { zipEntryNames } = await import('./fetch-onet.mjs'); return zipEntryNames(buf) }

/**
 * @param {object} o
 * @param {string} [o.base]        v0.5 feldolgozott JSON (vk-reference-data-v1.json)
 * @param {string} [o.baseZip]     v0.5 ZIP (a runner bontja ki)
 * @param {string} [o.onetDir]     kibontott O*NET 31.0 szöveges mappa
 * @param {string} [o.onetZip]     db_31_0_text.zip
 * @param {string} [o.onetProvenance] fetch-onet.mjs által írt provenance JSON (alap: a ZIP mellett)
 * @param {string} [o.crosswalk]   'from-base' | crosswalk-v06.json
 * @param {string} [o.expectManifest] „sha256  fájlnév” sorok
 * @param {object} o.methodology   v06-methodology.json
 * @param {Function} [o.validateSchema] az import-séma validátora
 * @param {boolean} [o.synthetic]  SZINTETIKUS tesztfutás: csak akkor engedett, ha a bázis MINDEN forrása szintetikus; ekkor az
 *                                 O*NET-forráskövetés hiánya nem blokkol, de a kimenet SZINTETIKUS jelölést kap (nem valódi adat)
 */
export async function resolveSources(o) {
  const checks = [], add = (id, status, detail_hu, extra = {}) => checks.push({ id, status, detail_hu, ...extra })
  const onetSpec = o.methodology.sources.onet, expected = onetSpec.expected_version
  const verTag = expected.replace('.', '_')   // 31.0 → 31_0 (db_31_0_text)
  const manifest = o.expectManifest && existsSync(o.expectManifest)
    ? Object.fromEntries(readFileSync(o.expectManifest, 'utf8').split(/\r?\n/).filter(Boolean).map(l => { const [h, ...n] = l.trim().split(/\s+/); return [n.join(' ').replace(/^\*/, ''), h.toLowerCase()] }))
    : null
  if (o.expectManifest && !manifest) add('manifest', 'BLOCKED', `Az elvárt hash-manifest nem található: ${o.expectManifest}`)
  const checkManifest = (name, hash) => manifest?.[name] && manifest[name] !== hash ? `${name}: SHA256 eltér a várt manifesttől` : null
  let base = null

  // ── 1. v0.5 bázis ──────────────────────────────────────────────────────────────────────────────────────────
  if (o.base) {
    if (!existsSync(o.base)) add('v05', 'BLOCKED', `A v0.5 referenciacsomag nem található: ${o.base}. Másold a .vk-test-env\\reference mappába (vk-reference-data-v1.json vagy a v0.5 ZIP).`)
    else {
      const buf = readFileSync(o.base), h = sha256(buf)
      try { base = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')) } catch { base = null }
      const mm = checkManifest(basename(o.base), h)
      if (!base) add('v05', 'BLOCKED', `A v0.5 csomag nem érvényes JSON: ${basename(o.base)} – a tulajdonosi v0.5 ZIP-ből bontsd ki újra.`, { sha256: h })
      else if (mm) add('v05', 'FAIL', mm, { sha256: h })
      else {
        const se = o.validateSchema ? o.validateSchema(base) : []
        if (se.length) add('v05', 'BLOCKED', `A v0.5 csomag nem felel meg az import-sémának (${se.length} hiba, pl. ${se.slice(0, 3).join('; ')}).`, { sha256: h })
        else add('v05', 'OK', `v0.5 csomag: ${base.dataset?.id} ${base.dataset?.version} · ${base.job_family_env_profile?.length ?? 0} család`, { sha256: h, file: basename(o.base), dataset_version: base.dataset?.version ?? null })
      }
    }
  } else if (o.baseZip) {
    if (!existsSync(o.baseZip)) add('v05', 'BLOCKED', `A v0.5 ZIP nem található: ${o.baseZip}.`)
    else {
      const buf = readFileSync(o.baseZip), h = sha256(buf)
      let names = null; try { names = await zipNames(buf) } catch { names = null }
      if (!names) add('v05', 'FAIL', `A v0.5 ZIP sérült vagy nem ZIP: ${basename(o.baseZip)}.`, { sha256: h })
      else if (!names.some(n => n.split(/[\\/]/).pop() === 'vk-reference-data-v1.json')) add('v05', 'BLOCKED', `A v0.5 ZIP-ben nincs vk-reference-data-v1.json (${basename(o.baseZip)}).`, { sha256: h })
      else add('v05', 'OK', `v0.5 ZIP: ${basename(o.baseZip)} (a runner bontja ki; a séma a kibontott JSON-on ellenőrződik)`, { sha256: h, file: basename(o.baseZip) })
    }
  } else add('v05', 'BLOCKED', 'Hiányzik a v0.5 referenciacsomag (privát tulajdonosi forrás). Másold a v0.5 ZIP-et vagy a vk-reference-data-v1.json-t a .vk-test-env\\reference mappába, majd futtasd újra. Helyettesítő adat nem készül.')

  // licencjelölés (a bázis forrásai)
  const licenses = []
  if (base) {
    for (const s of base.dataset?.sources ?? []) licenses.push({ source_id: s.source_id, license: s.license ?? null, class: classifyLicense(s.license, s.source_id) })
    const missing = licenses.filter(l => l.class === 'missing'), restricted = licenses.filter(l => l.class === 'restricted' || l.class === 'unknown')
    if (missing.length) add('license', 'BLOCKED', `Licencjelölés hiányzik a v0.5 forrás(ok)nál: ${missing.map(l => l.source_id).join(', ')}. Pótold a dataset.sources[].license mezőt (pl. „CC BY 4.0”, „KSH – korlátozott”).`)
    else add('license', 'OK', restricted.length
      ? `Licencjelölés rendben; korlátozott vagy ismeretlen licencű forrás: ${restricted.map(l => `${l.source_id} (${l.class})`).join(', ')} – nyers értékük nem kerül a kimenetbe.`
      : 'Licencjelölés rendben; korlátozott licencű forrás nincs.')
  }

  const allSynthetic = !!base && licenses.length > 0 && licenses.every(l => l.class === 'synthetic')
  if (o.synthetic && !allSynthetic) add('synthetic', 'BLOCKED', 'A --synthetic kapcsoló csak olyan bázissal használható, amelynek minden forrása szintetikus jelölésű; valódi v0.5 csomaggal tilos.')
  const synthetic = !!o.synthetic && allSynthetic

  // ── 2. O*NET 31.0 ──────────────────────────────────────────────────────────────────────────────────────────
  const fetchHint = `Futtasd a runnert -FetchOnet kapcsolóval (hivatalos, ingyenes O*NET ${expected}, CC BY 4.0), vagy tedd a db_${verTag}_text.zip-et a .vk-test-env\\reference\\sources mappába.`
  let zipHash = null
  if (o.onetZip) {
    if (!existsSync(o.onetZip)) add('onet_zip', 'BLOCKED', `Az O*NET ZIP nem található: ${o.onetZip}. ${fetchHint}`)
    else {
      const buf = readFileSync(o.onetZip); zipHash = sha256(buf)
      let names = null; try { names = await zipNames(buf) } catch { names = null }
      const need = [...Object.values(onetSpec.files), ...Object.values(onetSpec.reference_files ?? {})], have = new Set((names ?? []).map(n => n.split(/[\\/]/).pop()))
      const mm = checkManifest(basename(o.onetZip), zipHash)
      if (!names) add('onet_zip', 'FAIL', `Az O*NET ZIP sérült vagy nem ZIP: ${basename(o.onetZip)}.`, { sha256: zipHash })
      else if (mm) add('onet_zip', 'FAIL', mm, { sha256: zipHash })
      else if (need.some(n => !have.has(n))) add('onet_zip', 'BLOCKED', `Az O*NET ZIP-ből hiányzik: ${need.filter(n => !have.has(n)).join(', ')}. ${fetchHint}`, { sha256: zipHash })
      else add('onet_zip', 'OK', `O*NET ZIP: ${basename(o.onetZip)}`, { sha256: zipHash, file: basename(o.onetZip) })
    }
  }
  // provenance: kifejezett útvonal, vagy a ZIP mellett (fetch-onet.mjs írja); kézi letöltésnél a fájlnév igazolja a verziót
  const provPath = o.onetProvenance ?? (o.onetZip ? join(dirname(o.onetZip), basename(o.onetZip).replace(/\.zip$/i, '.provenance.json')) : null)
  if (o.onetProvenance && !existsSync(o.onetProvenance)) add('onet_provenance', 'BLOCKED', `Az O*NET forráskövetési fájl nem található: ${o.onetProvenance}. ${fetchHint}`)
  else if (provPath && existsSync(provPath)) {
    let prov = null; try { prov = JSON.parse(readFileSync(provPath, 'utf8')) } catch { prov = null }
    const probs = []
    if (!prov) probs.push('a provenance nem érvényes JSON')
    else {
      if (prov.version !== expected) probs.push(`verzió ${prov.version} (várt: ${expected})`)
      if (!/CC BY 4\.0/.test(prov.license ?? '')) probs.push(`licenc: ${prov.license ?? 'nincs'} (várt: CC BY 4.0)`)
      if (!ONET_HOST.test(prov.url ?? '')) probs.push(`nem a hivatalos onetcenter.org forrás: ${prov.url ?? 'nincs'}`)
      if (!prov.attribution) probs.push('hiányzó attribúció')
    }
    if (prov && zipHash && String(prov.sha256 ?? '').toLowerCase() !== zipHash) add('onet_provenance', 'FAIL', 'Az O*NET ZIP SHA256-ja eltér a rögzített forráskövetéstől (sérült vagy kicserélt fájl) – töröld, és töltsd le újra -FetchOnet kapcsolóval.')
    else if (probs.length) add('onet_provenance', 'BLOCKED', `Az O*NET forráskövetés nem megfelelő: ${probs.join('; ')}. ${fetchHint}`)
    else add('onet_provenance', 'OK', `O*NET ${prov.version} · ${prov.license} · hivatalos forrás · rögzített SHA256${zipHash ? ' egyezik' : ''}`, { license: prov.license, version: prov.version })
  } else if (o.onetZip || o.onetDir) {
    const name = `${o.onetZip ?? ''} ${o.onetDir ?? ''}`
    if (synthetic) add('onet_provenance', 'OK', 'SZINTETIKUS bemenet: O*NET-formátumú, de NEM hivatalos O*NET-adat – forráskövetés nincs és nem is állítható; a csomag nem valódi referenciaadat.', { synthetic: true })
    else if (new RegExp(`db_${verTag}_text`).test(name)) add('onet_provenance', 'OK', `Forráskövetési fájl nincs (kézi letöltés); a verziót a hivatalos csomagnév igazolja (db_${verTag}_text). Licenc: ${onetSpec.license} (módszertan).`, { license: onetSpec.license, version: expected, provenance_recorded: false })
    else add('onet_provenance', 'BLOCKED', `Az O*NET verziója nem igazolható (nincs forráskövetési fájl, és a név nem db_${verTag}_text). ${fetchHint}`)
  }
  const tableHashes = []
  if (o.onetDir) {
    if (!existsSync(o.onetDir) || !statSync(o.onetDir).isDirectory()) add('onet_files', 'BLOCKED', `Az O*NET mappa nem található: ${o.onetDir}. ${fetchHint}`)
    else {
      const { parseOnetTable } = await import('./reference-pipeline-v06.mjs')
      const probs = []
      for (const f of Object.values(onetSpec.files)) {
        const p = join(o.onetDir, f)
        if (!existsSync(p)) { probs.push(`hiányzik: ${f}`); continue }
        const buf = readFileSync(p), h = sha256(buf); tableHashes.push({ name: f, sha256: h })
        const mm = checkManifest(f, h); if (mm) { add('onet_files', 'FAIL', mm); continue }
        try { parseOnetTable(buf.toString('utf8'), f) } catch (e) { probs.push(e.message) }
      }
      // F25.1: a CX-skála horgonyai (Work Context Categories.txt) – a hivatalos csomag része; nélküle a skálaszemantika nem ellenőrizhető
      for (const f of Object.values(onetSpec.reference_files ?? {})) {
        const p = join(o.onetDir, f)
        if (!existsSync(p)) { probs.push(`hiányzik: ${f} (a skálahorgonyok ellenőrzéséhez)`); continue }
        const buf = readFileSync(p), h = sha256(buf); tableHashes.push({ name: f, sha256: h })
        const mm = checkManifest(f, h); if (mm) { add('onet_files', 'FAIL', mm); continue }
      }
      if (probs.length) add('onet_files', 'BLOCKED', `Az O*NET szöveges fájlok nem használhatók: ${probs.join('; ')}. ${fetchHint}`)
      else if (!checks.some(c => c.id === 'onet_files')) add('onet_files', 'OK', `O*NET táblák: ${tableHashes.map(t => t.name).join(', ')} (oszlopséma rendben)`, { files: tableHashes })
    }
  }
  if (!o.onetZip && !o.onetDir) add('onet_files', 'BLOCKED', `Hiányzik az O*NET ${expected} szöveges adatbázis. ${fetchHint}`)

  // ── 3. megfeleltetés ───────────────────────────────────────────────────────────────────────────────────────
  const cw = o.crosswalk ?? 'from-base'
  if (cw === 'from-base') {
    if (base) {
      const { crosswalkFromBase } = await import('./reference-pipeline-v06.mjs')
      const fams = crosswalkFromBase(base), n = Object.keys(fams).length
      if (!n) add('crosswalk', 'BLOCKED', 'A v0.5 csomagban nincs O*NET-SOC forráskövetés (source_occupation_codes), és crosswalk-v06.json sincs. Készíts megfeleltetés-fájlt a .vk-test-env\\reference\\crosswalk-v06.json helyre.')
      else add('crosswalk', 'OK', `Megfeleltetés a v0.5 forráskövetéséből: ${n} család (alternatív jelöltek: nem értékelt – szakértői megfeleltetés szükséges)`, { basis: 'v05_source_occupation_codes' })
    } else if (o.base || o.baseZip) add('crosswalk', 'OK', 'Megfeleltetés a v0.5 forráskövetéséből (a kibontott v0.5-ön ellenőrződik)', { basis: 'v05_source_occupation_codes' })
  } else if (!existsSync(cw)) add('crosswalk', 'BLOCKED', `A megfeleltetés-fájl nem található: ${cw}.`)
  else {
    const buf = readFileSync(cw), h = sha256(buf); let raw = null
    try { raw = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')) } catch { raw = null }
    if (!raw) add('crosswalk', 'BLOCKED', `A megfeleltetés-fájl nem érvényes JSON: ${basename(cw)}.`, { sha256: h })
    else {
      const missingLic = (raw.sources ?? []).filter(s => classifyLicense(s.license, s.source_id) === 'missing')
      try {
        const n = normalizeCrosswalk(raw.families, { basis: 'crosswalk_file', sources: [...(base?.dataset?.sources ?? []), ...(raw.sources ?? [])] })
        const alts = Object.values(n.families).reduce((a, f) => a + f.alternatives.length, 0)
        if (missingLic.length) add('crosswalk', 'BLOCKED', `A megfeleltetés-fájl forrásainál hiányzik a licencjelölés: ${missingLic.map(s => s.source_id).join(', ')}.`, { sha256: h })
        else add('crosswalk', 'OK', `Megfeleltetés-fájl: ${Object.keys(n.families).length} család, ${alts} alternatív jelölt${n.filtered.restricted_alternatives + n.filtered.restricted_primary_fields ? ` · licenc miatt kihagyva: ${n.filtered.restricted_alternatives + n.filtered.restricted_primary_fields}` : ''}`, { sha256: h, file: basename(cw), basis: 'crosswalk_file' })
      } catch (e) {
        if (!(e instanceof MappingError)) throw e
        add('crosswalk', 'BLOCKED', `A megfeleltetés-fájl hibás (${e.errors.length} hiba): ${e.errors.slice(0, 4).join('; ')}.`, { sha256: h })
      }
    }
  }

  const status = checks.some(c => c.status === 'FAIL') ? 'FAIL' : checks.some(c => c.status === 'BLOCKED') ? 'BLOCKED' : 'READY'
  const reasons = checks.filter(c => c.status !== 'OK').map(c => c.detail_hu)
  return { status, exit: RESOLVE_EXIT[status], synthetic, onet_expected_version: expected, checks, licenses, reasons, source_files: tableHashes }
}

/** Egysoros, tulajdonosnak érthető összegzés (a runner ezt a sort emeli ki: „F8 forrásfeloldás:”). */
export const resolveSummary = r => `F8 forrásfeloldás: ${r.status}${r.synthetic ? ' (SZINTETIKUS – nem valódi referenciaadat)' : ''}${r.reasons.length ? ' – ' + r.reasons.join(' | ') : r.synthetic ? ' – szintetikus tesztbemenet: séma és licencjelölés rendben, O*NET-forráskövetés NEM igazolt' : ' – minden forrás igazolt (hash, forráskövetés, licenc, séma)'}`

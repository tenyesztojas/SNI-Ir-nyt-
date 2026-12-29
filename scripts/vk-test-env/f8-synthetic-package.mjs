#!/usr/bin/env node
/**
 * F8 – SZINTETIKUS v0.6 tesztcsomag előállítása a valódi pipeline-nal (reference-pipeline-v06.mjs), helyi E2E-hez.
 *   node scripts/vk-test-env/f8-synthetic-package.mjs [--out=.vk-test-env/f8-synthetic]
 * A bemenet O*NET-FORMÁTUMÚ, de kitalált SYN.* azonosítójú, egységes 3.1 értékű sorokból áll: NEM valódi O*NET-adat,
 * NEM szakmai érték, production-importra NEM használható (a csomag methodology_ref-je „SZINT”). Kimenet: gitignore-olt mappa.
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
const out = resolve(process.argv.find(a => a.startsWith('--out='))?.slice(6) ?? '.vk-test-env/f8-synthetic')
const inDir = join(out, 'input'), onet = join(inDir, 'onet'); mkdirSync(onet, { recursive: true })
// F25.1: a szintetikus O*NET-táblák a módszertanból (stabil Element ID, 31.0 név, horgonyok) – nem sodródhatnak el tőle
const { syntheticOnetTexts } = await import('./onet-synthetic.mjs')
const methodology = JSON.parse(readFileSync(new URL('../../docs/vedett-karrier/reference/v06-methodology.json', import.meta.url), 'utf8'))
const SOCS = ['11-1111.00', '22-2222.00']
const T = syntheticOnetTexts(methodology, { socs: SOCS })
writeFileSync(join(onet, 'Work Context.txt'), T.work_context)
writeFileSync(join(onet, 'Abilities.txt'), T.abilities)
writeFileSync(join(onet, 'Work Context Categories.txt'), T.categories)
const base = { dataset: { id: 'vk-jobfamily-ref', version: '0.5.0', created_at: '2026-12-01', methodology_ref: 'SZINT', sources: [{ source_id: 'synthetic', name: 'S', version: '0', license: 'szintetikus – nem valódi adat (teszt)', url: 'https://example.test' }] },
  job_family_skills: [{ job_family_slug: 'a', skill_code: 'x', relevance: 'core', provenance: { kind: 'unknown', source_occupation_codes: SOCS, validation_status: 'unvalidated' } }],
  job_family_env_profile: [{ job_family_slug: 'a', entries: [] }] }
writeFileSync(join(inDir, 'base.json'), JSON.stringify(base))
// SZINTETIKUS megfeleltetés (fő jelölt + rangsor nélküli alternatívák) – a mezők útját teszteli, NEM szakmai megfeleltetés
const crosswalk = { crosswalk_version: 'SZINTETIKUS-0', sources: [{ source_id: 'synthetic', license: 'szintetikus – nem valódi adat (teszt)' }],
  families: { a: { primary: { onet_soc: SOCS, isco08: [] }, uncertainty: 'high', rationale_hu: 'SZINTETIKUS fő jelölt – csak teszt, nem szakmai megfeleltetés.',
    alternatives_status: 'assessed', alternatives: [
      { system: 'onet_soc', code: '33-3333.00', rationale_hu: 'SZINTETIKUS alternatíva – csak teszt.', uncertainty: 'high', source_id: 'synthetic' },
      { system: 'isco08', code: '9999', rationale_hu: 'SZINTETIKUS ISCO-alternatíva – csak teszt.', uncertainty: 'medium', source_id: 'synthetic' }] } } }
writeFileSync(join(inDir, 'crosswalk-v06.json'), JSON.stringify(crosswalk))
const pkgOut = join(out, 'out')
const r = spawnSync(process.execPath, ['scripts/vk-test-env/reference-pipeline-v06.mjs', `--base=${join(inDir, 'base.json')}`, `--onet-dir=${onet}`,
  `--crosswalk=${join(inDir, 'crosswalk-v06.json')}`, '--version=0.6.0', '--date=2026-12-22', `--out=${pkgOut}`, '--synthetic'], { stdio: 'inherit' })
const pkg = join(pkgOut, 'vk-reference-data-v0.6.0.json')
if (r.status !== 0 || !existsSync(pkg)) { console.error('FAIL: a szintetikus csomag nem készült el'); process.exit(1) }
console.log(`SZINTETIKUS v0.6 csomag (csak helyi teszthez): ${pkg}`)

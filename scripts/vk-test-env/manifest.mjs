#!/usr/bin/env node
/**
 * Karrier tesztkörnyezet – migrációs manifest (előállítás és ellenőrzés)
 *
 *   node scripts/vk-test-env/manifest.mjs           → supabase/test-env/karrier/MANIFEST.json
 *   node scripts/vk-test-env/manifest.mjs --check   → hash- és sorrend-ellenőrzés (hálózat nélkül)
 *
 * A manifest határozza meg, MIT és MILYEN SORRENDBEN szabad az új, üres Karrier
 * teszt-Supabase projektre alkalmazni. A repó többi migrációja NEM része.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = join(ROOT, 'supabase/test-env/karrier/MANIFEST.json')

const STEPS = [
  { id: 'base', path: 'supabase/test-env/karrier/00_base_shared_profiles.sql', kind: 'közös alapséma', depends_on: [], note: 'profiles, is_admin, handle_new_user, szerepkör-emelés tiltása (supabase/schema.sql részlete)' },
  { id: 'legacy-stub', path: 'supabase/test-env/karrier/01_legacy_employers_minimal.sql', kind: 'minimális technikai legacy', depends_on: ['base'], note: 'csak a VK FK-k, a hotfix és a leválasztás teszteléséhez szükséges oszlopok; régi üzleti mezők nélkül' },
  { id: 'vk-foundation', path: 'supabase/migrations/20260903_vedett_karrier_foundation.sql', kind: 'VK történeti', depends_on: ['base', 'legacy-stub'], note: 'VKMM (10/51), munkahely, munkakör, környezeti értékek, karrierprofil' },
  { id: 'vk-sprint3', path: 'supabase/migrations/20260903_vedett_karrier_sprint3.sql', kind: 'VK történeti', depends_on: ['vk-foundation'], note: 'munkakörcsaládok, képességek, iparágak (VK saját seed)' },
  { id: 'vk-sprint4', path: 'supabase/migrations/20260903_vedett_karrier_sprint4.sql', kind: 'VK történeti', depends_on: ['vk-sprint3'], note: 'munkáltatói bővítések, publikus nézet' },
  { id: 'vk-sprint5', path: 'supabase/migrations/20260903_vedett_karrier_sprint5.sql', kind: 'VK történeti', depends_on: ['vk-sprint4'], note: 'kompatibilitási eredmények' },
  { id: 'vk-sprint6', path: 'supabase/migrations/20260903_vedett_karrier_sprint6.sql', kind: 'VK történeti', depends_on: ['vk-sprint5'], note: 'lehetőségek, preferencialap' },
  { id: 'hotfix-employer-guard', path: 'supabase/migrations/20261211000000_vedettmunka_employers_status_guard.sql', kind: 'biztonsági hotfix', depends_on: ['base', 'legacy-stub'] },
  { id: 'hotfix-env-note', path: 'supabase/migrations/20261211000050_vedett_karrier_env_note_column_privacy.sql', kind: 'biztonsági hotfix', depends_on: ['vk-sprint4'] },
  { id: 'hotfix-legacy-write', path: 'supabase/migrations/20261211000060_vedett_karrier_legacy_owner_write_requires_approval.sql', kind: 'biztonsági hotfix', depends_on: ['vk-sprint6'] },
  { id: 'fixture-legacy', path: 'supabase/test-env/karrier/90_synthetic_legacy_fixture.sql', kind: 'szintetikus fixture (opcionális)', depends_on: ['hotfix-legacy-write'], params: ['legacy_user_id'], optional: true, note: 'régi kötésű szintetikus munkakör a leválasztás ellenőrzéséhez' },
  { id: 'f1-atomic', path: 'supabase/deploy/vedett_karrier_f1_atomic.sql', kind: 'F1 (atomi, egy tranzakció)', depends_on: ['hotfix-employer-guard', 'hotfix-env-note', 'hotfix-legacy-write'], note: 'tartalmazza: 20261212000000, 20261212000100, 20261212000200' },
  { id: 'f2-legacy-lockdown', path: 'supabase/migrations/20261213000000_vedettmunka_legacy_access_lockdown.sql', kind: 'F2 (régi VédettMunka kliens-hozzáférés lezárása)', depends_on: ['f1-atomic'], note: 'nem létező régi táblákat kihagy; adatot nem töröl' },
  { id: 'f4-reference-provenance', path: 'supabase/migrations/20261214000000_vedett_karrier_reference_provenance.sql', kind: 'F3/F4 (referenciaadat forráskövetés, additív)', depends_on: ['vk-sprint3'] },
  { id: 'f5-legal-consent', path: 'supabase/migrations/20261215000000_vedett_karrier_legal_consent.sql', kind: 'F5 (jogi napló, hozzájárulási kapu, megosztási lejárat, megőrzés)', depends_on: ['f1-atomic', 'f4-reference-provenance'] },
  { id: 'f9-expert-validation', path: 'supabase/migrations/20261223000000_vedett_karrier_expert_validation.sql', kind: 'F9 (szakértői validáció, additív)', depends_on: ['f5-legal-consent'] },
  { id: 'f11-uncertain-answers', path: 'supabase/migrations/20261223000100_vedett_karrier_uncertain_answers.sql', kind: 'F11 (bizonytalan válaszok, additív)', depends_on: ['f1-atomic'] },
  { id: 'f13-pilot', path: 'supabase/migrations/20261223000200_vedett_karrier_pilot.sql', kind: 'F13 (meghívásos pilot, alapból inaktív)', depends_on: ['f5-legal-consent'] },
  { id: 'f9-validation-workspace', path: 'supabase/migrations/20261229000000_vedett_karrier_validation_workspace.sql', kind: 'F9 szakértői munkafelület (CSV-import előnézet, additív)', depends_on: ['f9-expert-validation'] },
  { id: 'f19-preferencialap-v2', path: 'supabase/migrations/20261229000200_vedett_karrier_preferencialap_v2.sql', kind: 'F19 Preferencialap 2.0 (témaválasztás, megosztás-guard, additív)', depends_on: ['f5-legal-consent'] },
  { id: 'f17-f18-discovery', path: 'supabase/migrations/20261229000300_vedett_karrier_discovery_plan_saved.sql', kind: 'F17/F18 fejlődési terv, mentett lehetőségek (additív)', depends_on: ['f5-legal-consent', 'f1-atomic'] },
  { id: 'f13-f20-admin-pilot', path: 'supabase/migrations/20261229000400_vedett_karrier_admin_pilot.sql', kind: 'F13 pilotadmin + F20 adminfelület (napló, moderálás, szakértők, additív)', depends_on: ['f13-pilot', 'f9-expert-validation'] },
  { id: 'f21-security-hardening', path: 'supabase/migrations/20261229000500_vedett_karrier_f21_security_hardening.sql', kind: 'F21 biztonsági megerősítés (fióktörlés, profil-tulajdon, additív)', depends_on: ['f9-validation-workspace', 'f13-f20-admin-pilot'] },
  { id: 'f12-employer-profile-edit', path: 'supabase/migrations/20261230000000_vedett_karrier_employer_profile_edit.sql', kind: 'F12 jóváhagyott munkáltató szervezeti profiljának szerkesztése (ellenőrzési kérelem, napló, additív)', depends_on: ['f1-atomic', 'f5-legal-consent'] },
  { id: 'f9-validation-search-bulk', path: 'supabase/migrations/20261230000001_vedett_karrier_validation_search_bulk.sql', kind: 'F9 DB-oldali szűrés/lapozás + tömeges TOVABBI_INFO (additív)', depends_on: ['f9-validation-workspace', 'f21-security-hardening'] },
  { id: 'f21-truncate-hardening', path: 'supabase/migrations/20261230000200_vedett_karrier_truncate_hardening.sql', kind: 'F21 TRUNCATE-jog visszavonása a Karrier tábláin (anon/authenticated), csak jogelvétel, additív', depends_on: ['f9-validation-search-bulk', 'f12-employer-profile-edit'] },
  { id: 'f39-launch-mode', path: 'supabase/migrations/20261231000000_vedett_karrier_launch_mode.sql', kind: 'F39 központi üzemmód (CLOSED alapérték, csak szűkít; admin/orchestrátor váltás naplózva, additív)', depends_on: ['f5-legal-consent', 'f13-f20-admin-pilot'] },
  { id: 'f41-w1-security-hardening', path: 'supabase/migrations/20261231000010_vedett_karrier_w1_security_hardening.sql', kind: 'F41 jogosultság-szigorítás (search_path, TRUNCATE nézeteken, anon írásjog visszavonása; csak jogelvétel)', depends_on: ['f39-launch-mode', 'f21-truncate-hardening'] },
  { id: 'f34-share-token-hash', path: 'supabase/migrations/20261231000200_vedett_karrier_w3_share_token_hash.sql', kind: 'F34 megosztási token csak lenyomatként, kötelező lejárat (1/3/7 nap), 410/404 állapot (additív)', depends_on: ['f19-preferencialap-v2', 'f39-launch-mode'] },
  { id: 'f32-opportunity-reports', path: 'supabase/migrations/20261231000210_vedett_karrier_w3_opportunity_reports.sql', kind: 'F32 hirdetés-bejelentés (duplikáció- és napi korlát, admin moderáció, additív)', depends_on: ['f13-f20-admin-pilot'] },
  { id: 'f35-moderation-review', path: 'supabase/migrations/20261231000300_vedett_karrier_w4_moderation_review.sql', kind: 'F35/F38 visszaküldés javításra, újraküldés moderációra, szerveroldali admin lapozás (additív)', depends_on: ['f13-f20-admin-pilot', 'f21-truncate-hardening'] },
  { id: 'test-feature-flags', path: 'supabase/test-env/karrier/95_local_feature_flags.sql', kind: 'csak helyi teszt: funkciókapcsolók nyitása (productionben tilos)', depends_on: ['f5-legal-consent'] },
  { id: 'test-platform-home', path: 'supabase/test-env/karrier/96_local_platform_home_minimal.sql', kind: 'csak helyi teszt: a platform kezdőoldalának (/) üres technikai táblái (categories, places, programs – a repó production-definíciói)', depends_on: ['base'] },
  { id: 'test-launch-mode', path: 'supabase/test-env/karrier/97_local_launch_mode.sql', kind: 'csak helyi teszt: üzemmód PUBLIC_LAUNCH, hogy a régi kapcsolók érvényesüljenek (productionben tilos)', depends_on: ['f39-launch-mode', 'test-feature-flags'] },
  { id: 'test-platform-admin', path: 'supabase/test-env/karrier/98_local_platform_admin_minimal.sql', kind: 'csak helyi teszt/UAT: a platform /admin kezdőlapjának üres technikai táblái (reviews, reports, pwa_stats – a repó production-definíciói, F32)', depends_on: ['test-platform-home'] },
]

const INCLUDED_IN_ATOMIC = [
  'supabase/migrations/20261212000000_vedett_karrier_vk_employers.sql',
  'supabase/migrations/20261212000100_vedett_karrier_env_note_privacy_vk_owner.sql',
  'supabase/migrations/20261212000200_vedett_karrier_vk_employers_cutover.sql',
]

const EXCLUDED = [
  { path: 'supabase/migrations/20260829_vedettmunka.sql', reason: 'régi VédettMunka teljes séma üzleti mezőkkel – helyette a minimális technikai stub' },
  { path: 'supabase/migrations/20260830_vedettmunka_legal.sql', reason: 'régi VédettMunka jogi/hozzájárulási táblák – nem szükséges' },
  { path: 'supabase/migrations/20260901_vm_attributes.sql', reason: 'régi VédettMunka attribútum-taxonómia – clean-room: tiltott' },
  { path: 'supabase/migrations/20260902_vm_pictogram_system.sql', reason: 'régi VédettMunka piktogramrendszer – nem szükséges' },
  { path: 'supabase/deferred_migrations/20260922_vedett_karrier_easy_language_job_families.sql', reason: 'halasztott, tulajdonosi átnézésre vár – NEM alkalmazható' },
  { path: '(minden más supabase/migrations fájl)', reason: 'más modulok (Védett Család, Védett Útvonal stb.) – a Karrier tesztprojektbe nem kerülnek' },
]

// Sorvég-normalizált hash: Windows-on (core.autocrlf) is ugyanazt adja.
const sha = p => createHash('sha256').update(readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n')).digest('hex')

function build() {
  return {
    name: 'Védett Karrier – új, üres teszt-Supabase telepítési manifest',
    generated_by: 'scripts/vk-test-env/manifest.mjs',
    order: STEPS.map((s, i) => ({ order: i + 1, ...s, sha256: sha(s.path) })),
    included_in_atomic: INCLUDED_IN_ATOMIC.map(p => ({ path: p, sha256: sha(p), apply_directly: false })),
    excluded: EXCLUDED,
    platform_prerequisites: ['Supabase Auth (auth.users, auth.uid(), auth.role())', 'anon / authenticated / service_role szerepkörök', 'pgcrypto (gen_random_uuid)'],
  }
}

function check() {
  const cur = JSON.parse(readFileSync(OUT, 'utf8'))
  const exp = build()
  const errors = []
  if (JSON.stringify(cur) !== JSON.stringify(exp)) errors.push('A MANIFEST.json elavult vagy kézzel módosították (hash/sorrend eltérés).')
  const seen = new Set()
  for (const s of exp.order) {
    for (const d of s.depends_on) if (!seen.has(d)) errors.push(`${s.id}: függőség (${d}) később következik vagy hiányzik`)
    seen.add(s.id)
    if (/deferred_migrations/.test(s.path)) errors.push(`${s.path}: halasztott migráció nem lehet a sorrendben`)
  }
  for (const e of EXCLUDED) if (exp.order.some(s => s.path === e.path)) errors.push(`${e.path}: kizárt fájl a sorrendben`)
  if (errors.length) { console.error(errors.map(e => `HIBA: ${e}`).join('\n')); process.exit(1) }
  console.log(`Manifest rendben: ${exp.order.length} lépés, ${exp.included_in_atomic.length} atomi részfájl, ${EXCLUDED.length} kizárás.`)
}

export function loadManifest() {
  if (!existsSync(OUT)) throw new Error('MANIFEST.json hiányzik')
  const m = JSON.parse(readFileSync(OUT, 'utf8'))
  for (const s of m.order) if (sha(s.path) !== s.sha256) throw new Error(`Hash-eltérés: ${s.path}`)
  return { manifest: m, root: ROOT }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href || process.argv[1]?.endsWith('manifest.mjs')) {
  if (process.argv.includes('--check')) check()
  else { writeFileSync(OUT, JSON.stringify(build(), null, 2) + '\n'); console.log(`Kész: ${OUT}`) }
}

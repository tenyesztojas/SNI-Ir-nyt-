/**
 * W4 – F35 munkáltatói életciklus, F36 munkáltatói súgó, F40 magyar megnevezések – tiszta logika (DB nélkül).
 *   node --experimental-strip-types --test __tests__/vedett-karrier/vk-w4-employer-flow.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { opportunityLifecycle, OPPORTUNITY_LIFECYCLE_HU, allowedOpportunityActions, publishBlockReason, contactDetailMissing, mapReviewRpcError, MODERATION_EVENT_HU, type OpportunityLifecycle } from '../../lib/vedett-karrier/employer/opportunity-lifecycle.ts'
import { EMPLOYER_QUESTION_HELP, questionHelp, DEFAULT_QUESTION_HELP, UNKNOWN_OPTION_HU, BASICS_FIELD_HELP } from '../../lib/vedett-karrier/employer/help-texts.ts'
import { employmentLabelHu, familyLabelHu } from '../../lib/vedett-karrier/employer/labels.ts'
import { VKMM_SUB_DIMENSIONS as SUBS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'
import { computeCompatibility } from '../../lib/vedett-karrier/compatibility/engine.ts'
import { explainAll, categorize } from '../../lib/vedett-karrier/compatibility/explain.ts'

const ALL: OpportunityLifecycle[] = ['draft', 'paused', 'published', 'rejected', 'pending_review', 'archived']

test('F35 életciklus: státusz + első közzététel + moderáció → munkáltatói állapot', () => {
  assert.equal(opportunityLifecycle({ status: 'draft' }), 'draft')
  assert.equal(opportunityLifecycle({ status: 'draft', first_published_at: '2026-12-01T00:00:00Z' }), 'paused')
  assert.equal(opportunityLifecycle({ status: 'active' }), 'published')
  assert.equal(opportunityLifecycle({ status: 'closed' }), 'archived')
  assert.equal(opportunityLifecycle({ status: 'draft' }, { holdReason: 'Hiányos.', reviewRequestedAt: null }), 'rejected')
  assert.equal(opportunityLifecycle({ status: 'draft' }, { holdReason: 'Hiányos.', reviewRequestedAt: '2026-12-02T00:00:00Z' }), 'pending_review')
  // az archiválás végleges: zárolás mellett is archivált
  assert.equal(opportunityLifecycle({ status: 'closed' }, { holdReason: 'x', reviewRequestedAt: null }), 'archived')
})

test('F35 állapotjelző: minden állapotnak van magyar címkéje és magyarázata', () => {
  for (const lc of ALL) { assert.ok(OPPORTUNITY_LIFECYCLE_HU[lc].label.length > 3); assert.ok(OPPORTUNITY_LIFECYCLE_HU[lc].text.length > 10) }
  assert.equal(new Set(ALL.map(l => OPPORTUNITY_LIFECYCLE_HU[l].label)).size, ALL.length)
  for (const k of ['hold', 'review_requested', 'returned', 'released']) assert.ok(MODERATION_EVENT_HU[k])
})

test('F35 műveletek: archivált csak olvasható, visszaküldöttnél nincs közzététel, nem jóváhagyott munkáltató csak előnézet', () => {
  const ok = { employerApproved: true, roleActive: true }
  assert.deepEqual(allowedOpportunityActions('archived', ok), [])
  assert.ok(!allowedOpportunityActions('rejected', ok).includes('publish'))
  assert.ok(allowedOpportunityActions('rejected', ok).includes('request_review'))
  assert.ok(!allowedOpportunityActions('pending_review', ok).includes('publish'))
  assert.ok(!allowedOpportunityActions('pending_review', ok).includes('request_review'))
  assert.ok(allowedOpportunityActions('published', ok).includes('pause'))
  for (const lc of ALL) if (lc !== 'archived') assert.ok(allowedOpportunityActions(lc, ok).includes('archive'), lc)
  for (const lc of ALL) assert.ok(!allowedOpportunityActions(lc, { employerApproved: false, roleActive: true }).some(a => a !== 'preview'), lc)
  assert.ok(publishBlockReason('draft', { roleActive: false }))
  assert.equal(publishBlockReason('draft', { roleActive: true }), null)
})

test('F35 validáció: a kapcsolatfelvételi módhoz tartozó adat kötelező', () => {
  assert.ok(contactDetailMissing({ application_method: 'EMAIL', application_email: '' }))
  assert.ok(contactDetailMissing({ application_method: 'EXTERNAL_URL', application_url: '  ' }))
  assert.ok(contactDetailMissing({ application_method: 'CONTACT_INSTRUCTIONS', application_instructions_hu: null }))
  assert.equal(contactDetailMissing({ application_method: 'EMAIL', application_email: 'a@pelda.hu' }), null)
  assert.ok(/nincs|nem/i.test(mapReviewRpcError('not_held')) || mapReviewRpcError('not_held').length > 5)
  assert.ok(!/not_owner|not_held/.test(mapReviewRpcError('not_owner')), 'belső hibakód ne jelenjen meg a felületen')
})

test('F36 súgó: mind az 51 aktív aldimenzióhoz van egyedi magyarázat, példa és legalább egy „nem tudom” lehetőség', () => {
  assert.equal(SUBS.length, 51)
  for (const s of SUBS) {
    const h = EMPLOYER_QUESTION_HELP[s.code]
    assert.ok(h, `hiányzó súgó: ${s.code}`)
    assert.ok(h.explain.length >= 25 && h.explain.length <= 320, `${s.code} magyarázat hossza ${h.explain.length}`)
    assert.ok(h.example.length >= 15 && h.example.length <= 260, `${s.code} példa hossza`)
    assert.ok(h.unknown.length >= 1 && h.unknown.includes('dont_know'), `${s.code}: „Nem tudjuk” mindig elérhető`)
    assert.equal(questionHelp(s.code), h)
  }
  assert.equal(new Set(SUBS.map(s => EMPLOYER_QUESTION_HELP[s.code].explain)).size, SUBS.length, 'a magyarázatok egyediek')
  assert.equal(questionHelp('nem_letezo_kod'), DEFAULT_QUESTION_HELP)
  assert.ok(UNKNOWN_OPTION_HU.dont_know.label === 'Nem tudjuk' && UNKNOWN_OPTION_HU.varies.label === 'Helyzettől függ')
  for (const k of ['title', 'workplace', 'job_family', 'employment_type', 'summary', 'main_tasks']) assert.ok(BASICS_FIELD_HELP[k]?.explain && BASICS_FIELD_HELP[k]?.example, k)
})

test('F36 súgó: nincs tiltott kifejezés (régi termék, pontszám, alkalmasság, diagnózis, rangsor)', () => {
  const all = JSON.stringify({ EMPLOYER_QUESTION_HELP, BASICS_FIELD_HELP, UNKNOWN_OPTION_HU, DEFAULT_QUESTION_HELP })
  for (const bad of [/VédettMunka/i, /pontszám/i, /alkalmass/i, /diagnó/i, /rangsor/i, /autista/i, /fogyatékos/i, /betegség/i, /\bscore\b/i]) assert.ok(!bad.test(all), String(bad))
})

test('F36 + motor: a munkáltatói „nem tudom” ismeretlen marad (nincs értéksor) – UNKNOWN, soha nem nehézség vagy nulla', () => {
  const sub = SUBS.find(s => s.code === 'env_noise')!
  const pref = [{ sub_dimension_code: 'env_noise', importance_level: 'essential', is_unknown: false, user_note: null, preferred_max_value: 1, acceptable_max_value: 1,
    preferred_min_value: null, acceptable_min_value: null, preferred_categories_json: null, acceptable_categories_json: null, preferred_boolean: null,
    acceptable_boolean_json: null, preferred_min_frequency: null, preferred_max_frequency: null, acceptable_min_frequency: null, acceptable_max_frequency: null }]
  // a „Nem tudjuk” mentése törli az értéksort → a motor nem kap értéket
  const res = computeCompatibility(pref as any, [] as any, [sub])
  assert.equal(res[0].status, 'UNKNOWN')
  assert.equal(categorize(res[0]), 'UNKNOWN_CONDITION')
  // kontroll: egy tárolt (tartományon belüli) érték valódi összevetést ad, nem ismeretlent – ezért a „Nem tudjuk” az értéksort törli,
  // nem helyettesítő értéket ír (a tartományon kívüli 0-t a motor a W3/F33 javítás óta szintén ismeretlennek veszi)
  const storedRow = { id: 'x', job_role_id: 'jr', sub_dimension_code: 'env_noise', ordinal_value: 4, categorical_value: null, boolean_value: null, frequency_value: null, data_source: 'SELF_REPORTED' }
  const stored = computeCompatibility(pref as any, [storedRow] as any, [sub])
  assert.notEqual(stored[0].status, 'UNKNOWN', 'kontroll: tárolt érték esetén van összevetés – ezért kell az értéksort törölni')
  const outOfRange = computeCompatibility(pref as any, [{ ...(storedRow as any), ordinal_value: 0 }] as any, [sub])
  assert.equal(outOfRange[0].status, 'UNKNOWN', 'tartományon kívüli 0 → ismeretlen, soha nem a legkisebb terhelés')
  const ov = explainAll(res, [sub], { source: 'employer', employerUnknown: new Map([['env_noise', 'dont_know']]) } as any)
  const f = ov.findings.find(x => x.subDimensionCode === 'env_noise')!
  assert.ok(f, 'a megállapítás létezik')
  assert.equal(f.unknownMark?.side, 'employer'); assert.equal(f.unknownMark?.reason, 'dont_know')
  assert.equal(f.category, 'UNKNOWN_CONDITION')
  assert.equal(ov.counts.POSSIBLE_DIFFICULTY, 0)
})

test('F40: belső értékek helyett magyar megnevezés', () => {
  assert.equal(employmentLabelHu('part_time'), 'Részmunkaidő')
  assert.equal(employmentLabelHu('full_time'), 'Teljes munkaidő')
  assert.equal(employmentLabelHu(null), null)
  assert.ok(!/_/.test(employmentLabelHu('ismeretlen_ertek')!))
  assert.equal(familyLabelHu('adatbevitel-adatkezeles', { 'adatbevitel-adatkezeles': 'Adatbevitel és adatkezelés' }), 'Adatbevitel és adatkezelés')
  assert.equal(familyLabelHu('adatbevitel-adatkezeles', new Map([['adatbevitel-adatkezeles', 'Adatbevitel és adatkezelés']])), 'Adatbevitel és adatkezelés')
  const fb = familyLabelHu('adatbevitel-adatkezeles')!
  assert.ok(!fb.includes('-') && /^[A-ZÁÉÍÓÖŐÚÜŰ]/.test(fb))
})

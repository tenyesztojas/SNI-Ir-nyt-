#!/usr/bin/env node
/**
 * F15.4 – release-folytatás állapotgépe (tiszta logika, semmit nem futtat).
 * A megfigyelt tényekből (DB release-állapot, távoli main, Vercel production, smoke, monitorozás) levezeti a KÖVETKEZŐ
 * engedélyezett lépést. Háttér: az A szakaszban az X1 (DB) sikeres volt, az X2 (push) elakadt; a folytatás kézzel történt.
 *
 * Invariánsok (soha nem sérülhetnek):
 *  • complete DB-release után a migráció NEM fut újra; partial DB-állapot → STOP (nincs automatikus javítás vagy visszaállítás)
 *  • push csak normál fast-forward lehet a befagyasztott RC-re; eltérő/nem-ős távoli main → STOP; force soha
 *  • Vercel: ha a production már az RC-n van és READY, nincs új deploy; promotion csak READY RC-deploymentre
 *  • smoke-hiba → kód-rollback az előző production deploymentre (DB-visszaállítás NEM automatikus)
 */
import { pathToFileURL } from 'node:url'

export const STEPS = ['PRECHECK', 'X1_DB', 'X2_PUSH', 'X3_VERCEL', 'X4_SMOKE', 'X5_MONITOR', 'DONE']
const SHA = /^[0-9a-f]{40}$/

/**
 * facts: {
 *   rc, prodBase,                     – befagyasztott release commit, az előző production commit (40 jegyű)
 *   db: 'none'|'complete'|'partial'|null,
 *   remoteMain, rcContainsRemote,     – távoli main SHA; igaz, ha a remoteMain az RC őse (vagy azonos)
 *   pushError?: {code, retryable},    – a git-push-classify.mjs utolsó eredménye
 *   vercel?: {sha, state, isProduction}, prevProductionDeployment?,
 *   smoke?: 'pass'|'fail'|null, monitorMinutes?: number, monitorRequired?: number, runtimeErrors?: number,
 *   gatesOpen?: number,               – nyitott vk_settings funkciókapcsolók (read-only)
 *   hmacKeys?: number,                – VK HMAC-kulcsnevek száma (read-only, titok nélkül)
 *   releaseId?, expectedReleaseId?    – a DB release-naplóban rögzített és a jóváhagyott release azonosítója
 * }
 * Visszaad: { step, action, stop?: true, reason }
 */
export function nextAction(f) {
  const stop = (step, reason) => ({ step, action: 'STOP', stop: true, reason })
  if (!SHA.test(f.rc ?? '') || !SHA.test(f.prodBase ?? '')) return stop('PRECHECK', 'hiányzó vagy hibás rc/prodBase')
  if (f.db === 'partial') return stop('X1_DB', 'részleges DB-release: kézi vizsgálat (nincs automatikus újrafuttatás vagy visszaállítás)')
  if (f.db === null || f.db === undefined) return stop('PRECHECK', 'a DB release-állapota ismeretlen (read-only lekérdezés szükséges)')
  if ((f.gatesOpen ?? 0) > 0) return stop('PRECHECK', `nyitott funkciókapu (${f.gatesOpen}): release-folytatás TILOS, kézi vizsgálat`)
  if (f.expectedReleaseId !== undefined && f.releaseId !== undefined && f.releaseId !== null && f.releaseId !== f.expectedReleaseId)
    return stop('PRECHECK', 'a DB-ben rögzített release-azonosító eltér a jóváhagyottól')
  if (f.db === 'complete' && f.hmacKeys !== undefined && f.hmacKeys < 1) return stop('X1_DB', 'complete állapot HMAC-kulcs nélkül: inkonzisztens (új kulcs NEM generálható automatikusan)')
  const v0 = f.vercel
  if (v0?.isProduction && v0.sha && v0.sha !== f.rc && v0.sha !== f.prodBase) return stop('X3_VERCEL', 'a production deployment ismeretlen commitról fut (sem RC, sem előző production)')
  if (f.db === 'none') {
    if (f.remoteMain === f.rc) return stop('X1_DB', 'a kód már a main-en van, de a DB-release nincs alkalmazva: inkonzisztens állapot')
    return { step: 'X1_DB', action: 'APPLY_DB_RELEASE', reason: 'a DB-release még nincs alkalmazva (egy tranzakció, a jóváhagyott csomaggal)' }
  }
  // db === 'complete' → a migráció soha nem fut újra
  if (!SHA.test(f.remoteMain ?? '')) return stop('X2_PUSH', 'a távoli main állapota ismeretlen (git ls-remote sikertelen): nincs push')
  if (f.remoteMain !== f.rc) {
    if (f.remoteMain !== f.prodBase && !f.rcContainsRemote) return stop('X2_PUSH', 'a távoli main eltér és nem őse az RC-nek: force TILOS, kézi vizsgálat')
    if (!f.rcContainsRemote) return stop('X2_PUSH', 'az RC nem tartalmazza a távoli main-t: nem fast-forward')
    if (f.pushError) {
      if (f.pushError.retryable) return { step: 'X2_PUSH', action: 'RETRY_PUSH_FF', reason: `ismételhető push-hiba (${f.pushError.code}), visszalépéses várakozással` }
      if (f.pushError.code === 'WORKFLOW_SCOPE') return stop('X2_PUSH', 'a token nem módosíthat workflow-fájlt: a pusht workflow-jogosult csatornán kell végezni (tulajdonosi döntés)')
      return stop('X2_PUSH', `nem ismételhető push-hiba: ${f.pushError.code}`)
    }
    return { step: 'X2_PUSH', action: 'PUSH_FF', reason: `normál fast-forward: ${f.remoteMain.slice(0, 7)}..${f.rc.slice(0, 7)}` }
  }
  const v = f.vercel
  if (!v || v.sha !== f.rc) return { step: 'X3_VERCEL', action: 'WAIT_FOR_DEPLOYMENT', reason: 'az RC-deployment még nem látható' }
  if (v.state === 'ERROR' || v.state === 'CANCELED') return stop('X3_VERCEL', `az RC-deployment állapota ${v.state}: a production a régi kódon marad`)
  if (v.state !== 'READY') return { step: 'X3_VERCEL', action: 'WAIT_FOR_READY', reason: `deployment állapota: ${v.state}` }
  if (!v.isProduction) return { step: 'X3_VERCEL', action: 'PROMOTE_RC', reason: 'READY RC-deployment, de nem production (automatikus promotion szünetel)' }
  if (f.smoke === 'fail') {
    if (!f.prevProductionDeployment) return stop('X4_SMOKE', 'smoke-hiba és nincs ismert előző production deployment')
    return { step: 'X4_SMOKE', action: 'ROLLBACK_CODE', target: f.prevProductionDeployment, reason: 'smoke-hiba: kód-rollback az előző production deploymentre (DB marad, kapuk zárva)' }
  }
  if (f.smoke !== 'pass') return { step: 'X4_SMOKE', action: 'RUN_SMOKE', reason: 'production smoke még nem futott' }
  if ((f.runtimeErrors ?? 0) > 0) return { step: 'X5_MONITOR', action: 'ROLLBACK_CODE', target: f.prevProductionDeployment ?? null, reason: `${f.runtimeErrors} futásidejű hiba a monitorozás alatt` }
  if ((f.monitorMinutes ?? 0) < (f.monitorRequired ?? 30)) return { step: 'X5_MONITOR', action: 'MONITOR', reason: `monitorozás: ${f.monitorMinutes ?? 0}/${f.monitorRequired ?? 30} perc` }
  return { step: 'DONE', action: 'NONE', reason: 'minden lépés teljesült' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let buf = ''; process.stdin.setEncoding('utf8')
  process.stdin.on('data', d => { buf += d }).on('end', () => {
    try { const r = nextAction(JSON.parse(buf)); console.log(JSON.stringify(r)); process.exit(r.stop ? 3 : 0) }
    catch (e) { console.error(`HIBÁS BEMENET: ${e.message}`); process.exit(2) }
  })
}

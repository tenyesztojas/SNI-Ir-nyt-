/**
 * Védett Karrier – F25.1: SZINTETIKUS O*NET-táblák KIZÁRÓLAG a módszertanból (azonosító, 31.0 név, skála, horgonyok).
 * A tesztfixture így nem sodródhat el a módszertantól (a korábbi, beégetett 31.0 előtti nevek miatt a szintetikus teszt
 * PASS volt, a valódi forrás pedig ELEMENT_NOT_FOUND-dal megállt). Az értékek nem valódi adatok – csak a feldolgozási utat teszik próbára.
 */
export const ONET_HEAD = 'O*NET-SOC Code\tElement ID\tElement Name\tScale ID\tCategory\tData Value\tN\tRecommend Suppress'
export function methodologyElements(methodology, scale) {
  const seen = new Map()
  for (const spec of Object.values(methodology.sub_dimensions)) for (const e of spec.elements ?? []) if ((!scale || e.scale === scale) && !seen.has(`${e.id}|${e.scale}`)) seen.set(`${e.id}|${e.scale}`, e)
  return [...seen.values()]
}
/** over: { [soc]: { [elementName]: number | [number, 'Y'] } } – név szerinti felülírás (a módszertani 31.0 név) */
/** A szöveges táblák feldolgozva (parseOnetTable / parseOnetCategories átadandó) */
export function syntheticOnetTexts(methodology, { socs = ['11-1111.00', '22-2222.00'], value = 3.1, over = {}, eol = '\n' } = {}) {
  const inRange = (sc, v) => { const r = methodology.scales?.[sc]?.range ?? [1, 5]; return Math.min(r[1], Math.max(r[0], v)) }   // az alapérték a skála tartományán belül
  // over: a 31.0 név VAGY a 31.0 előtti név (name_legacy) szerint; value: szám vagy (soc, elem) => szám
  const line = (soc, e) => { const o = over[soc]?.[e.name] ?? (e.name_legacy ? over[soc]?.[e.name_legacy] : undefined); const dv = typeof value === 'function' ? value(soc, e) : value; const [v, s] = Array.isArray(o) ? o : [o ?? inRange(e.scale, dv), 'N']; return `${soc}\t${e.id}\t${e.name}\t${e.scale}\tn/a\t${v}\t20\t${s}` }
  const wcEls = [...methodologyElements(methodology, 'CX'), ...methodologyElements(methodology, 'CT')]
  const abEls = methodologyElements(methodology, 'IM')
  const wc = [ONET_HEAD, ...socs.flatMap(s => wcEls.map(e => line(s, e)))]
  if (wcEls[0]) wc.push(`${socs[0]}\t${wcEls[0].id}\t${wcEls[0].name}\tCXP\t1\t40\t20\tN`)   // CXP-sor: kategória-százalék, nem használható
  const ab = [ONET_HEAD, ...socs.flatMap(s => abEls.map(e => line(s, e)))]
  const cat = ['Element ID\tElement Name\tScale ID\tCategory\tCategory Description',
    ...methodologyElements(methodology, 'CX').flatMap(e => Object.entries(e.anchors ?? {}).map(([k, d]) => `${e.id}\t${e.name}\tCXP\t${k}\t${d}`))]
  return { work_context: wc.join(eol) + eol, abilities: ab.join(eol) + eol, categories: cat.join(eol) + eol }
}

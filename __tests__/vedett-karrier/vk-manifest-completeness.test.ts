/**
 * Integráció: minden későbbi (F9+) Karrier-migráció szerepel az izolált tesztkörnyezet manifestjében –
 * különben a friss helyi stack (apply-db) csendben a teljes séma nélkül épülne fel, és a DB-tesztek félrevezetnének.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

describe('apply-db manifest teljessége', () => {
  it('minden 20261223+ *_vedett_karrier_* migráció szerepel a manifestben', () => {
    const manifest = readFileSync('scripts/vk-test-env/manifest.mjs', 'utf8')
    // az apply-db a generált MANIFEST.json-t olvassa: annak is tartalmaznia kell (a `manifest.mjs --check` a hash-egyezést is ellenőrzi)
    const json = readFileSync('supabase/test-env/karrier/MANIFEST.json', 'utf8')
    const files = readdirSync('supabase/migrations').filter(f => /^\d{14}_vedett_karrier_.*\.sql$/.test(f) && f >= '20261223')
    assert.ok(files.length >= 8)
    for (const f of files) assert.ok(manifest.includes(`supabase/migrations/${f}`), `${f} hiányzik a manifestből`)
    for (const f of files) assert.ok(json.includes(`supabase/migrations/${f}`), `${f} hiányzik a MANIFEST.json-ból (futtasd: node scripts/vk-test-env/manifest.mjs)`)
  })
})

describe('Preferencialap megjelenítés (integrációs regresszió)', () => {
  it('a címsort csak akkor hagyja el, ha azonos a már megjelenített címmel (egysoros/régi lap tartalma nem tűnhet el)', () => {
    const src = readFileSync('components/vedett-karrier/PreferenceSheetText.tsx', 'utf8')
    assert.match(src, /omitTitleIfEquals !== undefined && b\.text === omitTitleIfEquals\.trim\(\)/)
    for (const f of ['app/vedett-karrier/preferencialap/megosztas/[token]/page.tsx', 'app/vedett-karrier/preferencialap/PreferenceDocumentViewer.tsx'])
      assert.doesNotMatch(readFileSync(f, 'utf8'), /showTitle=\{false\}/, f)
  })
})

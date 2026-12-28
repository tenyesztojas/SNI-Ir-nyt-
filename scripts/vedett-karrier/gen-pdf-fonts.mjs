#!/usr/bin/env node
/**
 * F19 – a preferencialap-PDF beágyazott betűkészletének előállítása (egyszeri, determinisztikus).
 * Forrás: a már telepített @fontsource/nunito (SIL Open Font License 1.1) WOFF-fájljai – új függőség nincs.
 * Kimenet: lib/vedett-karrier/pdf/nunito-fonts.generated.ts (base64 WOFF; futásidőben zlib-bel bontjuk ki),
 * így a PDF-útvonal nem függ a node_modules futásidejű elérhetőségétől (serverless/standalone/Windows).
 *   node scripts/vedett-karrier/gen-pdf-fonts.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
const require = createRequire(import.meta.url)
const dir = join(require.resolve('@fontsource/nunito/package.json'), '..', 'files')
const files = {
  regularLatin: 'nunito-latin-400-normal.woff',
  regularLatinExt: 'nunito-latin-ext-400-normal.woff',
  boldLatin: 'nunito-latin-700-normal.woff',
  boldLatinExt: 'nunito-latin-ext-700-normal.woff',
}
let out = `/* eslint-disable */
// GENERÁLT FÁJL – ne szerkeszd kézzel. Előállítás: node scripts/vedett-karrier/gen-pdf-fonts.mjs
// Nunito – Copyright 2014 The Nunito Project Authors (https://github.com/googlefonts/nunito)
// SIL Open Font License, Version 1.1 (https://openfontlicense.org). Forrás: @fontsource/nunito WOFF-alkészletek.
export const NUNITO_WOFF_BASE64 = {\n`
for (const [k, f] of Object.entries(files)) out += `  ${k}: '${readFileSync(join(dir, f)).toString('base64')}',\n`
out += `} as const\n`
writeFileSync(join(process.cwd(), 'lib/vedett-karrier/pdf/nunito-fonts.generated.ts'), out)
console.log('OK', Object.keys(files).length, 'betűkészlet')

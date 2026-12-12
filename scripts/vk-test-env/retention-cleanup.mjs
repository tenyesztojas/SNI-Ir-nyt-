#!/usr/bin/env node
/**
 * F5 – Védett Karrier megőrzési cleanup (05 nyilvántartás célértékei: eredmény 90 nap, lejárt lehetőség 90 nap,
 * munkáltatói audit 12 hónap). Alapból DRY-RUN; törlés csak --apply mellett, kizárólag a helyi Docker-Supabase-en
 * vagy az engedélyezett Karrier tesztprojekten (_guard.mjs). Éles cron NINCS beállítva; a régi VédettMunka adataihoz
 * nem nyúl. A törlés a szűk jogosultságú vk_retention_cleanup() függvényen át fut (service_role).
 */
import { assertKarrierTestTarget, need, main } from './_guard.mjs'

await main(async () => {
  const dbUrl = need(process.env, 'VK_TEST_DB_URL')
  const urls = process.env.VK_TEST_TARGET === 'local' ? [dbUrl] : [dbUrl, need(process.env, 'VK_TEST_SUPABASE_URL')]
  assertKarrierTestTarget({ env: process.env, urls })
  const apply = process.argv.includes('--apply')
  const pg = (await import('pg')).default
  const db = new pg.Client({ connectionString: dbUrl, ssl: process.env.VK_TEST_TARGET === 'local' ? false : { rejectUnauthorized: true } })
  await db.connect()
  try {
    await db.query('BEGIN'); await db.query('SET LOCAL ROLE service_role')
    const { rows } = await db.query('select public.vk_retention_cleanup($1) as r', [!apply])
    await db.query('COMMIT')
    console.log(`${apply ? 'Törölve' : 'Dry-run (semmi nem törlődött)'}: ${JSON.stringify(rows[0].r)}`)
  } catch (e) { await db.query('ROLLBACK').catch(() => {}); throw e } finally { await db.end() }
})

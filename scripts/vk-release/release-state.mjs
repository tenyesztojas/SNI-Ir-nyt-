#!/usr/bin/env node
/**
 * Védett Karrier release állapota (none | complete | partial) READ ONLY lekérdezéssel – a release.sh állapotgépe használja.
 * Környezet: mint a preflight-readonly.mjs (VK_RELEASE_ENV, VK_RELEASE_PROJECT_REF, VK_RELEASE_DB_URL).
 * Kimenet: egyetlen szó a stdout-on. Kilépési kód: 0 (állapot kiírva), 1 hiba, 2 tiltott cél.
 */
import { resolveTarget } from './preflight-readonly.mjs'
import { collectFacts, releaseState } from './preflight-lib.mjs'

let t; try { t = resolveTarget(process.env) } catch (e) { console.error(`HIBÁS PARAMÉTER: ${e.message}`); process.exit(2) }
const pg = (await import('pg')).default
const cfg = { connectionString: t.url, ssl: t.env === 'local' ? false : { rejectUnauthorized: true }, options: '-c default_transaction_read_only=on' }
if (t.env === 'local' && process.env.PGHOST_SOCKET?.startsWith('/')) cfg.host = process.env.PGHOST_SOCKET   // helyi teszt: Unix-socket
const client = new pg.Client(cfg)
try { await client.connect(); console.log(releaseState(await collectFacts(client))) }
catch (e) { console.error(`HIBA: ${e.code ?? ''} ${String(e.message).replace(/postgres(ql)?:\/\/\S+/g, '***')}`); process.exit(1) }
finally { await client.end().catch(() => {}) }

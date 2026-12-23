#!/usr/bin/env node
/**
 * Csak helyi teszthez: HTTPS-előtét a helyi `next start` elé (127.0.0.1), hogy a böngészős teszt a production
 * feltételei szerint fusson (a CSP `upgrade-insecure-requests` http alatt az űrlap-navigációt megszakítaná).
 * A CSP-t és más biztonsági fejlécet NEM módosít. Önaláírt tanúsítvány: a tesztböngésző ignoreHTTPSErrors-szal fogadja.
 *   node scripts/vk-test-env/https-proxy-local.mjs --cert=<pem> --key=<pem> --listen=3443 --target=3100
 */
import https from 'node:https'
import http from 'node:http'
import { readFileSync } from 'node:fs'
const a = Object.fromEntries(process.argv.slice(2).map(x => x.replace(/^--/, '').split('=')))
const listen = Number(a.listen ?? 3443), target = Number(a.target ?? 3100)
https.createServer({ cert: readFileSync(a.cert), key: readFileSync(a.key) }, (req, res) => {
  const p = http.request({ host: '127.0.0.1', port: target, method: req.method, path: req.url, headers: { ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-host': req.headers.host } }, r => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res) })
  p.on('error', () => { res.writeHead(502); res.end('proxy hiba') })
  req.pipe(p)
}).listen(listen, '127.0.0.1', () => console.log(`HTTPS-előtét: https://127.0.0.1:${listen} → http://127.0.0.1:${target}`))

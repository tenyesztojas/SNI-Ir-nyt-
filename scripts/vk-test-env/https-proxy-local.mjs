#!/usr/bin/env node
/**
 * OPCIONÁLIS, csak helyi teszthez: HTTPS-előtét a helyi `next start` elé (127.0.0.1) – production-szerű, proxy mögötti
 * futás ellenőrzésére (ezzel derült ki, hogy az abszolút 303-as Location a CSP form-action 'self' miatt megszakad;
 * a végpont azóta relatív Location-t ad). A böngészős E2E sima http-n is fut.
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

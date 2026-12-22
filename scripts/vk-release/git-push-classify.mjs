#!/usr/bin/env node
/**
 * F15.1 – git push hibakimenet osztályozása és titokmaszkolása.
 * Háttér: az A szakasz X2 lépésében a telepítő eldobta a git stderr-t, így a push elutasításának oka nem látszott
 * (valószínűleg hiányzó `workflow` jogosultság, mert a commit .github/workflows fájlt tartalmazott).
 * Használat: git push … 2>&1 | node scripts/vk-release/git-push-classify.mjs   → JSON {code, hint_hu, retryable, masked}
 * A kimenet SOHA nem tartalmaz tokent, jelszót vagy hitelesítő adatot tartalmazó URL-t.
 */
import { pathToFileURL } from 'node:url'

const RULES = [
  ['WORKFLOW_SCOPE', /refusing to allow .* to create or update workflow|without `?workflow`? scope/i, false,
    'A token nem módosíthat .github/workflows fájlt: workflow jogosultság kell, vagy a pusht olyan csatornán kell végezni, amelynek ez engedélyezett.'],
  ['BRANCH_PROTECTION', /protected branch hook declined|GH006|required status check|Changes must be made through a pull request|push declined due to repository rule/i, false,
    'Ágvédelmi szabály tiltja a közvetlen pusht (kötelező ellenőrzés vagy pull request).'],
  ['NON_FAST_FORWARD', /\(non-fast-forward\)|\(fetch first\)|Updates were rejected because the (tip|remote)/i, false,
    'A távoli ág időközben megváltozott: nem fast-forward. Force push TILOS – STOP, vizsgálat szükséges.'],
  ['AUTH', /Authentication failed|Invalid username or (password|token)|could not read Username|terminal prompts disabled|HTTP Basic: Access denied|401/i, false,
    'Hitelesítési hiba: hiányzó vagy lejárt hitelesítő adat.'],
  ['PERMISSION', /Permission to .* denied|403|Write access to repository not granted|not allowed to push/i, false,
    'A fióknak nincs írási joga ehhez a repositoryhoz vagy ághoz.'],
  ['LARGE_FILE', /GH001|exceeds GitHub's file size limit|large files detected/i, false, 'Túl nagy fájl a pushban.'],
  ['SECRET_SCANNING', /GH013|push protection|secret scanning|contains secrets?/i, false, 'A GitHub titokvédelme blokkolta a pusht: titok gyanú a commitban. Nem kerülhető meg.'],
  ['NETWORK', /Could not resolve host|Connection (timed out|reset|refused)|Failed to connect|RPC failed|early EOF|unexpected disconnect|SSL_ERROR|gnutls_handshake|TLS/i, true,
    'Hálózati vagy TLS-hiba: ismételhető (visszalépéses várakozással).'],
  ['SERVER', /HTTP 5\d\d|The requested URL returned error: 5\d\d|Internal Server Error|Service Unavailable/i, true, 'Szolgáltatói oldali hiba: ismételhető.'],
]

export function mask(text) {
  return String(text ?? '')
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1***@')
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '***')
    .replace(/\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})\b/g, '***')
    .replace(/\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***')
    .replace(/((?:authorization|password|passwd|token|secret|apikey|api_key)\s*[:=]\s*)(?:(?:Bearer|Basic|token)\s+)?(?!\*\*\*)(\S+)/gi, '$1***')
}

export function classifyPushOutput(text, exitCode = 1) {
  const masked = mask(text).split(/\r?\n/).filter(l => l.trim()).slice(-20).join('\n')
  if (exitCode === 0) return { code: 'OK', retryable: false, hint_hu: 'A push sikeres.', masked }
  for (const [code, re, retryable, hint] of RULES) if (re.test(text)) return { code, retryable, hint_hu: hint, masked }
  return { code: 'UNKNOWN', retryable: false, hint_hu: 'Ismeretlen push-hiba: a maszkolt kimenet alapján kézi vizsgálat szükséges.', masked }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const exit = Number(process.argv.find(a => a.startsWith('--exit='))?.slice(7) ?? 1)
  let buf = ''; process.stdin.setEncoding('utf8')
  process.stdin.on('data', d => { buf += d }).on('end', () => { process.stdout.write(JSON.stringify(classifyPushOutput(buf, exit)) + '\n') })
}

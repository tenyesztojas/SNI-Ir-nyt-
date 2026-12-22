import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { classifyPushOutput, mask } from '../../scripts/vk-release/git-push-classify.mjs'

const TOKEN = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'
const cases: [string, string, boolean][] = [
  [` ! [remote rejected] 0a57e17 -> main (refusing to allow a Personal Access Token to create or update workflow \`.github/workflows/vk-karrier-ci-test.yml\` without \`workflow\` scope)`, 'WORKFLOW_SCOPE', false],
  ['remote: error: GH006: Protected branch update failed for refs/heads/main.', 'BRANCH_PROTECTION', false],
  [' ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs', 'NON_FAST_FORWARD', false],
  [' ! [rejected]        main -> main (fetch first)', 'NON_FAST_FORWARD', false],
  ["fatal: Authentication failed for 'https://github.com/x/y.git/'", 'AUTH', false],
  ['remote: Permission to x/y.git denied to someone.\nfatal: unable to access: The requested URL returned error: 403', 'PERMISSION', false],
  ['remote: error: GH013: Repository rule violations found\nremote: - Push cannot contain secrets', 'SECRET_SCANNING', false],
  ['fatal: unable to access: Could not resolve host: github.com', 'NETWORK', true],
  ['error: RPC failed; curl 56 Recv failure: Connection reset by peer', 'NETWORK', true],
  ['fatal: unable to access: The requested URL returned error: 503', 'SERVER', true],
  ['valami egészen más', 'UNKNOWN', false],
]

test('push-kimenet osztályozása: minden ismert hibatípus a helyes kódot és ismételhetőséget kapja', () => {
  for (const [text, code, retry] of cases) {
    const r = classifyPushOutput(text, 1)
    assert.equal(r.code, code, text); assert.equal(r.retryable, retry, text); assert.ok(r.hint_hu.length > 10)
  }
  assert.equal(classifyPushOutput('To github.com:x/y.git\n   1f7170c..0a57e17  main -> main', 0).code, 'OK')
})

test('titokmaszkolás: token, URL-be ágyazott hitelesítő, JWT, Bearer, jelszó-mező soha nem jelenik meg', () => {
  const raw = [`fatal: unable to access 'https://x-access-token:${TOKEN}@github.com/o/r.git/': 403`, `token=${TOKEN}`,
    'Authorization: Bearer abcdefghijklmnop123', 'password: hunter2hunter2', 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZSJ9.c2lnbmF0dXJlMTIz',
    'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz'].join('\n')
  const r = classifyPushOutput(raw, 1)
  for (const secret of [TOKEN, 'hunter2hunter2', 'abcdefghijklmnop123', 'eyJyb2xlIjoic2VydmljZSJ9', 'github_pat_11ABCDEFG', 'x-access-token:'])
    assert.ok(!r.masked.includes(secret), `szivárgás: ${secret}`)
  assert.equal(r.code, 'PERMISSION')
  assert.match(mask('https://user:pw@example.com/a'), /^https:\/\/\*\*\*@example\.com\/a$/)
  assert.equal(mask('nincs benne titok'), 'nincs benne titok')
})

test('a maszkolt kimenet legfeljebb 20 nem üres sor', () => {
  const r = classifyPushOutput(Array.from({ length: 100 }, (_, i) => `sor ${i}`).join('\n'), 1)
  assert.equal(r.masked.split('\n').length, 20); assert.ok(r.masked.endsWith('sor 99'))
})

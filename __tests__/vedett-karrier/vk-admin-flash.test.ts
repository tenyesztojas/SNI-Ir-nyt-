/** F20 regresszió: az admin-művelet visszajelzése a keretben is megjelenik, így a router.refresh() utáni sor-áthelyezés nem tünteti el. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('a VkAdminShell tartalmazza az állandó helyű VkAdminFlash állapotüzenetet', () => {
  const s = readFileSync('components/vedett-karrier/admin/VkAdminShell.tsx', 'utf8')
  assert.match(s, /import VkAdminFlash from '\.\/VkAdminFlash'/)
  assert.ok(s.indexOf('<VkAdminFlash />') > -1 && s.indexOf('<VkAdminFlash />') < s.indexOf('{children}'))
})

test('a műveletgomb a frissítés ELŐTT jelzi a keretnek az eredményt', () => {
  const s = readFileSync('components/vedett-karrier/admin/VkAdminActionButton.tsx', 'utf8')
  const f = s.indexOf('vkAdminFlash(r.message'), r = s.indexOf('router.refresh()')
  assert.ok(f > -1 && r > f)
})

test('a VkAdminFlash role=status, aria-live és eseményalapú', () => {
  const s = readFileSync('components/vedett-karrier/admin/VkAdminFlash.tsx', 'utf8')
  assert.match(s, /role="status"/); assert.match(s, /aria-live="polite"/); assert.match(s, /addEventListener\(VK_ADMIN_FLASH_EVENT/)
})

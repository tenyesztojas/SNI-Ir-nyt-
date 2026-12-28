/**
 * F9 – szakértői döntések POST végpontja (hagyományos űrlapküldés → 303 → teljes oldalbetöltés).
 * Ok: a szerverművelet utáni kliensoldali átirányítás ugyanerre az útvonalra üres oldalt hagyott (böngészős E2E-vel igazolva).
 * CSRF: csak azonos eredetű kérés – Sec-Fetch-Site: same-origin, ennek hiányában Origin/Referer = a kérés hostja;
 * a Supabase-munkamenet sütije SameSite=Lax. (Az útvonalon no-referrer policy van, ezért az Origin „null” lehet.)
 */
import { NextResponse, type NextRequest } from 'next/server'
import { isSameOriginRequest } from '../../../../lib/vedett-karrier/validation/same-origin'
import { decideCore, bulkDecideCore, importPreviewCore, importApplyCore, importCancelCore, PATH } from '../../../../lib/vedett-karrier/validation/decide.server'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) return new NextResponse('Tiltott kérés.', { status: 403 })
  const form = await req.formData()
  const op = String(form.get('op') ?? '')
  const ops: Record<string, (f: FormData) => Promise<string>> = {
    decide: decideCore, bulk: bulkDecideCore, import_preview: importPreviewCore, reimport: importPreviewCore,
    import_apply: importApplyCore, import_cancel: importCancelCore,
  }
  const fn = Object.hasOwn(ops, op) ? ops[op] : undefined
  const target = fn ? await fn(form) : `${PATH}?err=${encodeURIComponent('Ismeretlen művelet.')}`
  // RELATÍV Location: mindig azonos eredetű (a CSP form-action 'self' az átirányítás célját is ellenőrzi;
  // a req.url hostja proxy/előtét mögött eltérhet a böngészőben látottól)
  if (!target.startsWith('/') || target.startsWith('//')) return new NextResponse('Érvénytelen átirányítás.', { status: 500 })
  return new NextResponse(null, { status: 303, headers: { Location: target, 'Cache-Control': 'private, no-store' } })
}

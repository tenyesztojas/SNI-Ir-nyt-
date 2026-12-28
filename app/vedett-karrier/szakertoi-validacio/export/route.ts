/**
 * F9 – CSV-export a szakértői munkafelület AKTUÁLIS (szűrt) nézetéből (szakértő vagy admin; RLS a végső döntő).
 * Ugyanazok az URL-paraméterek, mint a listanézetben (q, family, sub, dimension, source, status, unc); szűrő nélkül a teljes csomag.
 * A sor_id és sor_ellenorzo azonos az offline csomaggal, így a visszaimport ellenőrizhető. CSV-injekció ellen a =,+,-,@ kezdetű
 * cellák semlegesítve (model.neutralizeCell).
 */
import { NextResponse, type NextRequest } from 'next/server'
import { getValidationAccess, listBatches, listItems, myCurrentDecisions } from '../../../../lib/vedett-karrier/validation/data'
import { exportCsv, applyFilter, FilterInput } from '../../../../lib/vedett-karrier/validation/model'
import { VKMM_SUB_DIMENSIONS } from '../../../../lib/vedett-karrier/seed/vkmm-seed'

export const dynamic = 'force-dynamic'
const SUB = new Map(VKMM_SUB_DIMENSIONS.map(s => [s.code, s]))

export async function GET(req: NextRequest) {
  const acc = await getValidationAccess()
  if (!acc.userId || (!acc.isExpert && !acc.isAdmin)) return new NextResponse('Nincs jogosultság.', { status: 403 })
  const sp = req.nextUrl.searchParams
  const id = sp.get('batch') ?? ''
  const batch = (await listBatches()).find(b => b.id === id)
  if (!batch) return new NextResponse('A csomag nem található.', { status: 404 })
  const items = await listItems(batch.id)
  const mine = await myCurrentDecisions(batch.id, acc.userId)
  // szűrő nélküli hívás (régi link) = teljes csomag; különben a listanézettel azonos szűrés
  const filtered = sp.has('status')
    ? applyFilter(items, mine, FilterInput.parse(Object.fromEntries(['q', 'family', 'sub', 'dimension', 'source', 'status', 'unc'].map(k => [k, sp.get(k) ?? undefined]))), {
      dimOf: c => (c ? SUB.get(c)?.dimension_code : undefined) ?? '',
      nameOf: i => (i.sub_dimension_code ? SUB.get(i.sub_dimension_code)?.name_user_hu : undefined) ?? '',
    })
    : items
  const csv = exportCsv(filtered, mine)
  return new NextResponse(csv, { headers: {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="szakertoi-validacio-${batch.code}.csv"`,
    'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff',
  } })
}

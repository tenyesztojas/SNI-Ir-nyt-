/**
 * F9 – a saját döntésállapotot is tartalmazó CSV-export az offline átnézéshez (szakértő vagy admin; RLS a végső döntő).
 * A sor_id és sor_ellenorzo azonos az offline csomaggal, így a visszaimport ellenőrizhető.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { getValidationAccess, listBatches, listItems, myCurrentDecisions } from '../../../../lib/vedett-karrier/validation/data'
import { exportCsv } from '../../../../lib/vedett-karrier/validation/model'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const acc = await getValidationAccess()
  if (!acc.userId || (!acc.isExpert && !acc.isAdmin)) return new NextResponse('Nincs jogosultság.', { status: 403 })
  const id = req.nextUrl.searchParams.get('batch') ?? ''
  const batch = (await listBatches()).find(b => b.id === id)
  if (!batch) return new NextResponse('A csomag nem található.', { status: 404 })
  const csv = exportCsv(await listItems(batch.id), await myCurrentDecisions(batch.id, acc.userId))
  return new NextResponse(csv, { headers: {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="szakertoi-validacio-${batch.code}.csv"`,
    'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow',
  } })
}

/**
 * Védett Karrier – Képességtérkép
 * /vedett-karrier/kepessegek
 * Server Component (auth guard: page-szintű getUser() redirect)
 */

import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { KarrierLoading } from '@/components/vedett-karrier/KarrierStatus'
import { getAllSkills } from '@/lib/vedett-karrier/skills/data'
import { loadUserSkills } from '@/lib/vedett-karrier/skills/data'
import SkillMapClient from '@/components/vedett-karrier/kepessegek/SkillMapClient'
import { requireKarrierPersonalization } from '@/lib/vedett-karrier/legal/consent'
import { KarrierFlowNav, KarrierNextStep, KarrierPrivacyNote, KarrierWhy } from '@/components/vedett-karrier/KarrierFlowNav'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Képességtérkép – Védett Karrier', robots: { index: false, follow: false } }

export default async function KepessegekPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/belepes?next=/vedett-karrier/kepessegek')
  await requireKarrierPersonalization(user.id, '/vedett-karrier/kepessegek')   // F5: hozzájárulás nélkül nincs személyre szabott adat

  // F16: kapu a Suspense előtt (valódi átirányítás), a képességlista betöltése alatt oldalon belüli betöltési állapot
  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <KarrierFlowNav current="kepessegek" />
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Képességtérkép</h1>
      <p className="text-sm font-semibold text-teal-800 mb-3">Mit tudok megcsinálni?</p>
      <p className="text-sm text-gray-600 mb-2">
        Megjelölöd, mit tudsz megcsinálni. Ez nem vizsga. Nincs jó vagy rossz válasz.
      </p>
      <div className="mb-4"><KarrierWhy step="kepessegek" /></div>
      <KarrierPrivacyNote />
      <Suspense fallback={<KarrierLoading label="Képességtérkép betöltése…" />}>
        <SkillMapBody userId={user.id} />
      </Suspense>
      <KarrierNextStep from="kepessegek" />
    </div>
  )
}

async function SkillMapBody({ userId }: { userId: string }) {
  const [allSkills, userSkills] = await Promise.all([
    getAllSkills(),
    loadUserSkills(userId),
  ])
  return <SkillMapClient allSkills={allSkills} initialUserSkills={userSkills} />
}

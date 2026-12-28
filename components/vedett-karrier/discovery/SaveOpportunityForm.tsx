/**
 * F18 – lehetőség mentése / eltávolítása a privát listából (szerverműveletes űrlap, JavaScript nélkül is működik).
 * A munkáltató nem látja, ki mentette a lehetőséget. Bejelentkezés / hozzájárulás nélkül csak tájékoztató link.
 */
import Link from 'next/link'
import { saveOpportunity, unsaveOpportunity } from '@/lib/vedett-karrier/discovery/actions'

interface Props { opportunityId: string; title: string; saved: boolean; canSave: boolean; loggedIn: boolean; returnTo: string }

export default function SaveOpportunityForm({ opportunityId, title, saved, canSave, loggedIn, returnTo }: Props) {
  if (!canSave) {
    return loggedIn
      ? <Link href={`/vedett-karrier/hozzajarulas?next=${encodeURIComponent(returnTo)}`} className="text-xs font-medium text-teal-800 underline">Mentéshez hozzájárulás szükséges<span className="sr-only">: {title}</span></Link>
      : <Link href={`/belepes?next=${encodeURIComponent(returnTo)}`} className="text-xs font-medium text-teal-800 underline">Jelentkezz be a mentéshez<span className="sr-only">: {title}</span></Link>
  }
  return (
    <form action={saved ? unsaveOpportunity : saveOpportunity}>
      <input type="hidden" name="opportunityId" value={opportunityId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <button type="submit"
        className={`rounded-full border px-3 py-1.5 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${saved ? 'border-teal-700 bg-teal-700 text-white hover:bg-teal-800' : 'border-teal-700 text-teal-800 hover:bg-teal-50'}`}>
        {saved ? '★ Mentve – eltávolítás' : '☆ Mentés'}<span className="sr-only">: {title}</span>
      </button>
    </form>
  )
}

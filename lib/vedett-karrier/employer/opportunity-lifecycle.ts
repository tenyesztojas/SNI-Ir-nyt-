/**
 * Védett Karrier – W4/F35: álláslehetőség közzétételi életciklusa (tiszta logika, kliensről és szerverről is importálható).
 *
 * Az adatbázis-státusz (draft | active | closed) nem változik. A munkáltató által látott állapotot a státusz, az első
 * közzététel időpontja és a moderációs adatok (admin zárolás indoklással, újrabeküldési kérelem) együtt határozzák meg:
 *
 *   piszkozat ──közzététel──▶ közzétett ──szüneteltetés──▶ szüneteltetett ──közzététel──▶ közzétett
 *       │                        │  admin visszaküldés (indoklással)
 *       │                        ▼
 *       │                  visszaküldve ──javítás + újrabeküldés──▶ moderációra vár ──admin jóváhagyás──▶ (piszkozat/szüneteltetett: újra közzétehető)
 *       │                        ▲                                        │ admin újbóli visszaküldés
 *       │                        └────────────────────────────────────────┘
 *   bármely nem archivált ──archiválás──▶ archivált (végleges, csak olvasható; nyilvánosan nem látható)
 *
 * A moderáció utólagos (F20): közzététel nem vár előzetes jóváhagyásra; a „moderációra vár” állapot a visszaküldött elem
 * újrabeküldése után áll elő. A zárolás alatt az adatbázis-trigger megakadályozza a közzétételt (fail-closed).
 */

export type OpportunityLifecycle = 'draft' | 'paused' | 'published' | 'rejected' | 'pending_review' | 'archived'

export interface OpportunityModeration {
  /** az admin indoklása (zárolás / visszaküldés); null = nincs zárolás */
  holdReason: string | null
  /** a munkáltató újrabeküldte moderációra (ISO időpont); null = nincs függő kérelem */
  reviewRequestedAt: string | null
  /** a kapcsolódó munkakör zárolt (a lehetőség ettől sem tehető közzé) */
  roleHeld?: boolean
}

export function opportunityLifecycle(
  opp: { status: string; first_published_at?: string | null },
  mod: OpportunityModeration | null = null,
): OpportunityLifecycle {
  if (opp.status === 'closed') return 'archived'
  if (mod?.holdReason) return mod.reviewRequestedAt ? 'pending_review' : 'rejected'
  if (opp.status === 'active') return 'published'
  return opp.first_published_at ? 'paused' : 'draft'
}

export const OPPORTUNITY_LIFECYCLE_HU: Record<OpportunityLifecycle, { label: string; text: string; tone: 'neutral' | 'info' | 'ok' | 'warn' | 'muted' }> = {
  draft: { label: 'Piszkozat', tone: 'neutral', text: 'Még nem nyilvános. Nézd meg az előnézetet, és ha minden rendben, tedd közzé.' },
  paused: { label: 'Szüneteltetve', tone: 'neutral', text: 'Korábban már közzétetted, most átmenetileg nem nyilvános. Bármikor újra közzéteheted.' },
  published: { label: 'Közzétéve', tone: 'ok', text: 'Nyilvános: az álláskeresők látják. A moderátor utólag ellenőrizheti.' },
  rejected: { label: 'Visszaküldve javításra', tone: 'warn', text: 'A moderátor visszaküldte – az indoklást lent olvashatod. Javítsd a lehetőséget, majd küldd újra moderációra. Addig nem tehető közzé.' },
  pending_review: { label: 'Moderációra vár', tone: 'info', text: 'Újraküldted moderációra. Most nincs teendőd; a döntésről itt értesülsz. Addig nem tehető közzé.' },
  archived: { label: 'Archivált', tone: 'muted', text: 'Lezárva, csak olvasható. Nyilvánosan nem látható.' },
}

export type OpportunityAction = 'edit' | 'preview' | 'publish' | 'pause' | 'archive' | 'request_review'

/**
 * Az adott állapotban felkínálható munkáltatói műveletek. A tényleges jogosultságot a szerver és az adatbázis
 * (RLS, triggerek, SECURITY DEFINER függvények) is ellenőrzi; ez csak a felület döntése (fail-closed: ismeretlen → semmi).
 */
export function allowedOpportunityActions(
  lc: OpportunityLifecycle,
  ctx: { employerApproved: boolean; roleActive: boolean; roleHeld?: boolean },
): OpportunityAction[] {
  if (!ctx.employerApproved) return lc === 'archived' ? [] : ['preview']
  switch (lc) {
    case 'draft':
    case 'paused':
      // a közzététel gombja akkor is látszik, ha a munkakör nem aktív: a szerver érthető hibával utasítja el,
      // a felület pedig előre jelzi az okot (publishBlockReason) – így a munkáltató nem keresi a hiányzó gombot
      return ['edit', 'preview', 'publish', 'archive']
    case 'published':
      return ['edit', 'preview', 'pause', 'archive']
    case 'rejected':
      return ['edit', 'preview', 'request_review', 'archive']
    case 'pending_review':
      return ['edit', 'preview', 'archive']
    case 'archived':
      return []
    default:
      return []
  }
}

/** Ha a közzététel nem lehetséges, az ok magyarul (null = közzétehető). */
export function publishBlockReason(lc: OpportunityLifecycle, ctx: { roleActive: boolean; roleHeld?: boolean }): string | null {
  if (lc === 'archived') return 'Archivált lehetőség nem tehető közzé.'
  if (lc === 'published') return 'A lehetőség már közzé van téve.'
  if (lc === 'rejected') return 'A moderátor visszaküldte: javítás után küldd újra moderációra.'
  if (lc === 'pending_review') return 'Moderációra vár – a döntésig nem tehető közzé.'
  if (ctx.roleHeld) return 'A kapcsolódó munkakör moderálás alatt áll.'
  if (!ctx.roleActive) return 'A lehetőség csak aktív munkakörhöz tehető közzé. Előbb aktiváld a munkakört.'
  return null
}

export const MODERATION_EVENT_HU: Record<string, string> = {
  hold: 'A moderátor visszaküldte javításra',
  review_requested: 'Újraküldve moderációra',
  returned: 'A moderátor újra visszaküldte',
  released: 'A moderátor jóváhagyta (a zárolás feloldva)',
}

export const MODERATION_REVIEW_NOTE_MAX = 500

const REVIEW_RPC_ERROR_HU: Record<string, string> = {
  not_authenticated: 'A művelethez be kell jelentkezned.',
  not_owner: 'Az elem nem található, vagy nincs hozzá jogosultságod.',
  archived: 'Archivált elem nem küldhető moderációra.',
  not_held: 'Ez az elem nincs visszaküldve – nincs mit újraküldeni.',
  note_too_long: `A megjegyzés legfeljebb ${MODERATION_REVIEW_NOTE_MAX} karakter lehet.`,
  invalid_kind: 'Érvénytelen kérés.',
}

export function mapReviewRpcError(message: string | null | undefined): string {
  const m = message ?? ''
  for (const k of Object.keys(REVIEW_RPC_ERROR_HU)) if (m.includes(k)) return REVIEW_RPC_ERROR_HU[k]
  return 'A művelet nem sikerült. Próbáld újra később.'
}

/** W4/F35: a választott kapcsolatfelvételi módhoz tartozó adat kötelező (különben az álláskereső nem tudna jelentkezni). */
export function contactDetailMissing(o: { application_method?: string | null; application_url?: string | null; application_email?: string | null; application_instructions_hu?: string | null }): string | null {
  if (o.application_method === 'EXTERNAL_URL' && !o.application_url?.trim()) return 'Külső jelentkezési oldalnál add meg az oldal címét (URL).'
  if (o.application_method === 'EMAIL' && !o.application_email?.trim()) return 'E-mailes kapcsolatfelvételnél add meg az e-mail-címet.'
  if (o.application_method === 'CONTACT_INSTRUCTIONS' && !o.application_instructions_hu?.trim()) return 'Útmutatós kapcsolatfelvételnél írd le, hogyan lehet jelentkezni.'
  return null
}

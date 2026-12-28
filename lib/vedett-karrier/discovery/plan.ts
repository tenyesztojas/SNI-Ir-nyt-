/**
 * Védett Karrier – F17 opcionális fejlődési terv: tiszta validáció, címkék, javaslatok.
 *
 * A terv a felhasználó SAJÁT, szerkeszthető jegyzete kis lépésekről. Nem kötelező, bármikor megszakítható
 * („szünetel”), törölhető. Nem minősít (nincs „teljesítmény”, pontszám, haladási százalék), nem diagnosztizál,
 * és nem ígér elhelyezkedést.
 */
import { z } from 'zod'

export const PLAN_STATUSES = ['planned', 'in_progress', 'done', 'paused'] as const
export type PlanStatus = typeof PLAN_STATUSES[number]
export const PLAN_STATUS_LABEL_HU: Record<PlanStatus, string> = {
  planned: 'Tervezem',
  in_progress: 'Folyamatban',
  done: 'Megcsináltam',
  paused: 'Szünetel',
}
export const PLAN_MAX_STEPS = 30
export const PLAN_TITLE_MAX = 200
export const PLAN_NOTE_MAX = 1000

const slugRe = /^[a-z0-9][a-z0-9áéíóöőúüű_-]{0,80}$/i
const optionalText = (max: number) => z.string().max(max).transform(s => s.trim()).transform(s => (s === '' ? null : s)).nullable().optional()

export const PlanStepInput = z.object({
  title: z.string().transform(s => s.trim()).pipe(z.string().min(1, 'Írj be egy rövid lépést.').max(PLAN_TITLE_MAX, `Legfeljebb ${PLAN_TITLE_MAX} karakter.`)),
  note: optionalText(PLAN_NOTE_MAX),
  family: z.string().regex(slugRe).nullable().optional().or(z.literal('').transform(() => null)),
  skill: z.string().max(100).regex(/^[a-z0-9_.-]*$/i).nullable().optional().or(z.literal('').transform(() => null)),
  status: z.enum(PLAN_STATUSES).optional(),
})
export type PlanStepInputT = z.infer<typeof PlanStepInput>

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** FormData → nyers objektum (csak a várt mezők). */
export function planFormToObject(fd: FormData): Record<string, string | null> {
  const get = (k: string) => { const v = fd.get(k); return typeof v === 'string' ? v : null }
  return { title: get('title') ?? '', note: get('note'), family: get('family'), skill: get('skill'), status: get('status') || null }
}

export function parsePlanStep(fd: FormData): { ok: true; data: PlanStepInputT } | { ok: false; error: string } {
  const raw = planFormToObject(fd)
  const r = PlanStepInput.safeParse({ ...raw, status: raw.status ?? undefined })
  if (!r.success) return { ok: false, error: r.error.issues[0]?.message ?? 'Érvénytelen adat.' }
  return { ok: true, data: r.data }
}

/** Kis, semleges lépésjavaslatok (a felhasználó választhat, szerkesztheti, vagy figyelmen kívül hagyhatja). */
export function suggestPlanSteps(input: { familyName?: string; developableSkillNames?: string[]; questions?: string[] }): string[] {
  const out: string[] = []
  if (input.familyName) out.push(`Elolvasom a(z) „${input.familyName}” munkatípus leírását.`)
  for (const s of (input.developableSkillNames ?? []).slice(0, 2)) out.push(`Kipróbálok egy rövid gyakorlást ebben: ${s.toLowerCase()}.`)
  if ((input.questions ?? []).length > 0) out.push('Felírom, mit szeretnék megkérdezni egy munkahelyen.')
  out.push('Megnézek egy munkalehetőséget, és elolvasom a munkakörülményeket.')
  return out.slice(0, 5)
}

/** Helyfoglaló a sorrendhez: a felhasználó által választott pozíciók csere-alapú mozgatása (nem rangsor). */
export function swapTarget<T extends { id: string; position: number }>(steps: T[], id: string, dir: 'up' | 'down'): [T, T] | null {
  const sorted = [...steps].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
  const i = sorted.findIndex(s => s.id === id)
  const j = dir === 'up' ? i - 1 : i + 1
  if (i < 0 || j < 0 || j >= sorted.length) return null
  return [sorted[i], sorted[j]]
}

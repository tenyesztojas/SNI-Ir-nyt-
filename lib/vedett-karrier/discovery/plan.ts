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

export interface PlanSuggestion { title: string; why: string }

/**
 * F30 – kis, semleges lépésjavaslatok „Miért javasoljuk?” indoklással. Az indoklás KIZÁRÓLAG a meglévő Iránytű-logika
 * tényeire hivatkozik (a munkatípust az Iránytű mutatta; a képesség a munkatípus kapcsolódó képességei közül való, és
 * még nincs jelölve; vannak tisztázandó kérdések) – új szakmai értéket, pontszámot vagy alkalmassági ítéletet nem tartalmaz.
 * Ha a képesség–munkatípus kapcsolat előzetes (nem szakértő által ellenőrzött), ezt az indoklás kimondja.
 */
export function suggestPlanStepsWithReasons(input: { familyName?: string; developableSkillNames?: string[]; questions?: string[]; skillLinkPreliminary?: boolean }): PlanSuggestion[] {
  const out: PlanSuggestion[] = []
  const fam = input.familyName
  if (fam) out.push({
    title: `Elolvasom a(z) „${fam}” munkatípus leírását.`,
    why: 'A Karrieriránytű ezt a munkatípust is mutatta neked. A leírásból megtudhatod, milyen feladatok tartoznak hozzá.',
  })
  for (const s of (input.developableSkillNames ?? []).slice(0, 2)) out.push({
    title: `Kipróbálok egy rövid gyakorlást ebben: ${s.toLowerCase()}.`,
    why: `Ez a képesség gyakran előfordul ${fam ? `a(z) „${fam}” munkatípusban` : 'ebben a munkatípusban'}, tanulható, és még nem jelölted a Képességtérképen. Nem feltétel, és nem jelenti, hogy nem lennél alkalmas.`
      + (input.skillLinkPreliminary ? ' A képesség és a munkatípus kapcsolata előzetes adat, szakértő még nem ellenőrizte.' : ''),
  })
  if ((input.questions ?? []).length > 0) out.push({
    title: 'Felírom, mit szeretnék megkérdezni egy munkahelyen.',
    why: 'Néhány munkakörülményről nincs biztos információ, vagy a válaszod „nem tudom / helyzettől függ” volt. Ezeket érdemes egy konkrét munkahelyen megkérdezni.',
  })
  out.push({
    title: 'Megnézek egy munkalehetőséget, és elolvasom a munkakörülményeket.',
    why: 'Egy konkrét munka körülményeit összevetheted azzal, amit a Munkaprofilodban megadtál.',
  })
  return out.slice(0, 5)
}

/** Kis, semleges lépésjavaslatok (a felhasználó választhat, szerkesztheti, vagy figyelmen kívül hagyhatja). */
export function suggestPlanSteps(input: { familyName?: string; developableSkillNames?: string[]; questions?: string[] }): string[] {
  return suggestPlanStepsWithReasons(input).map(s => s.title)
}

/** F30 – állapot szerinti szűrő (`?allapot=`): 'osszes' vagy egy terv-állapot. Ismeretlen érték → 'osszes'. */
export type PlanFilter = 'osszes' | PlanStatus
export function parsePlanFilter(raw: string | undefined | null): PlanFilter {
  return raw && (PLAN_STATUSES as readonly string[]).includes(raw) ? (raw as PlanStatus) : 'osszes'
}
export function filterPlanSteps<T extends { status: PlanStatus }>(steps: T[], f: PlanFilter): T[] {
  return f === 'osszes' ? steps : steps.filter(s => s.status === f)
}
/** Lépések száma állapotonként (tájékoztatás a szűrőgombokon – nem haladási százalék, nem pontszám). */
export function countPlanByStatus(steps: { status: PlanStatus }[]): Record<PlanStatus, number> {
  const c = { planned: 0, in_progress: 0, done: 0, paused: 0 } as Record<PlanStatus, number>
  for (const s of steps) if (s.status in c) c[s.status]++
  return c
}
/** A „Kész” gomb célállapota: kész lépésnél visszaállítás „Tervezem”-re, egyébként „Megcsináltam”. */
export function toggleDoneTarget(status: PlanStatus): PlanStatus {
  return status === 'done' ? 'planned' : 'done'
}

/** Helyfoglaló a sorrendhez: a felhasználó által választott pozíciók csere-alapú mozgatása (nem rangsor). */
export function swapTarget<T extends { id: string; position: number }>(steps: T[], id: string, dir: 'up' | 'down'): [T, T] | null {
  const sorted = [...steps].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
  const i = sorted.findIndex(s => s.id === id)
  const j = dir === 'up' ? i - 1 : i + 1
  if (i < 0 || j < 0 || j >= sorted.length) return null
  return [sorted[i], sorted[j]]
}

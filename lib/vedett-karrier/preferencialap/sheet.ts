/**
 * F19 – Preferencialap 2.0: témánként kiválasztható, szerkeszthető, előnézettel jóváhagyott összefoglaló.
 *
 * DETERMINISZTIKUS (nincs AI). Tiszta függvények: a kliens előnézete és a szerveroldali mentés ugyanazzal a
 * kóddal áll össze; a szerver mindig az adatbázisban tárolt Munkaprofilból számol újra (a kliens sorait nem hiszi el).
 *
 * Adatminimalizálás:
 * - csak a felhasználó által kiválasztott témák kerülnek bele;
 * - a „Nem szeretnék válaszolni” válasz SOHA nem kerül bele (még említésként sem);
 * - a Munkaprofil privát megjegyzései (user_note) nem kerülnek bele automatikusan;
 * - diagnózis / egészségügyi adat nem kerül bele automatikusan: a sablon csak munkakörülmény-preferenciát ír,
 *   a saját szövegben talált egészségügyi kifejezésekre a felület figyelmeztet (a döntés a felhasználóé).
 */
import type { SavedDimensionRow } from '../profile/types'
import type { VkmmSubDimension } from '../types'
import { generateBlockText } from './template.ts'

export const SHEET_TEMPLATE_VERSION = 2
export const SHEET_LIMITS = { title: 120, intro: 1500, topicText: 800 } as const

export interface PreferenceTopic {
  code: string
  label_hu: string
  hint_hu: string
  subCodes: readonly string[]
}

/** A 10 megosztható téma és a meglévő Munkaprofil-kérdések hozzárendelése. */
export const PREFERENCE_TOPICS: readonly PreferenceTopic[] = [
  { code: 'kommunikacio', label_hu: 'Kommunikáció', hint_hu: 'Szóban, írásban, telefonon vagy megbeszélésen hogyan megy jól.',
    subCodes: ['comm_verbal_direct', 'comm_written', 'comm_phone', 'comm_meetings', 'comm_unexpected', 'comm_customer'] },
  { code: 'kiszamithatosag', label_hu: 'Kiszámíthatóság', hint_hu: 'Egyértelmű utasítások, prioritások és határidők.',
    subCodes: ['task_instruction_clarity', 'task_priority_clarity', 'task_unexpected', 'time_schedule_variability', 'time_deadline_pressure'] },
  { code: 'feladatatadas', label_hu: 'Feladatátadás', hint_hu: 'Hogyan érdemes elmagyarázni és átadni egy feladatot.',
    subCodes: ['task_written_instruction', 'support_visual_instruction', 'task_complexity', 'autonomy_task_order', 'autonomy_help_access'] },
  { code: 'megszakitasok', label_hu: 'Megszakítások', hint_hu: 'Feladatváltás, párhuzamos feladatok, félbeszakítás.',
    subCodes: ['task_interruptions', 'task_switching', 'task_parallel'] },
  { code: 'erzekszervi', label_hu: 'Érzékszervi környezet', hint_hu: 'Zaj, fény, zsúfoltság, hőmérséklet, csendes hely.',
    subCodes: ['env_noise', 'env_light', 'env_visual_busyness', 'env_crowding', 'env_temperature', 'location_quiet_space', 'location_open_office'] },
  { code: 'szunetek', label_hu: 'Szünetek', hint_hu: 'Szünetek kiszámíthatósága és a saját munkatempó.',
    subCodes: ['time_break_predictability', 'autonomy_pace'] },
  { code: 'munkarend', label_hu: 'Munkarend', hint_hu: 'Munkaidő, műszak, túlóra, munkavégzés helye, utazás.',
    subCodes: ['time_schedule_type', 'time_shift_work', 'time_overtime', 'location_type', 'location_travel'] },
  { code: 'valtozasok', label_hu: 'Változások előzetes jelzése', hint_hu: 'Mennyivel előre jó tudni egy változásról.',
    subCodes: ['support_change_notice'] },
  { code: 'betanulas', label_hu: 'Betanulás', hint_hu: 'Betanítás, mentor, kijelölt kapcsolattartó.',
    subCodes: ['support_onboarding_quality', 'support_mentor', 'support_contact_person'] },
  { code: 'visszajelzes', label_hu: 'Visszajelzés', hint_hu: 'Milyen gyakran és kitől jó visszajelzést kapni.',
    subCodes: ['support_feedback_freq', 'social_manager_contact'] },
] as const

export const TOPIC_CODES: readonly string[] = PREFERENCE_TOPICS.map(t => t.code)
export const TOPIC_LABELS: readonly string[] = PREFERENCE_TOPICS.map(t => t.label_hu)
export const INTRO_HEADING = 'Bemutatkozás'
export const SHEET_HEADINGS: readonly string[] = [INTRO_HEADING, ...TOPIC_LABELS]

/** Saját szöveg tisztítása: vezérlő- és irányváltó karakterek ki, max. 2 üres sor, levágás. */
export function sanitizeOwnText(s: unknown, max: number): string {
  if (typeof s !== 'string') return ''
  return s.normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max)
    .trim()
}
/** A sor eleji „• ” jelet kivédjük, hogy a saját szöveg ne utánozzon generált sort; a témacímeket se. */
function ownTextLines(text: string): string[] {
  return text.split('\n').map(l => l.replace(/^\s*[•*-]\s+/, '– ')).map(l => (SHEET_HEADINGS.includes(l.trim()) ? `${l.trim()}.` : l))
}

/** Egy téma automatikusan előállított sorai a mentett Munkaprofilból. */
export function topicLines(topic: PreferenceTopic, savedRows: SavedDimensionRow[], subs: VkmmSubDimension[]): { lines: string[]; codes: string[] } {
  const lines: string[] = [], codes: string[] = []
  for (const code of topic.subCodes) {
    const sub = subs.find(s => s.code === code && s.is_active)
    const row = savedRows.find(r => r.sub_dimension_code === code)
    if (!sub || !row) continue
    if (row.is_unknown) {
      if (row.unknown_reason === 'prefer_not') continue                    // soha nem kerül bele
      if (row.unknown_reason === 'depends') { lines.push(`${sub.name_user_hu}: ez helyzettől függ, szívesen egyeztetem.`); codes.push(code); continue }
      lines.push(`${sub.name_user_hu}: ezt még nem tudom pontosan, szívesen egyeztetem.`); codes.push(code); continue
    }
    const t = generateBlockText(row, sub)
    if (/Nincs megadott preferencia\.$|Nincs elegendő adat\.$/.test(t)) continue
    lines.push(t); codes.push(code)
  }
  return { lines, codes }
}

export interface TopicPreview { code: string; label_hu: string; hint_hu: string; lines: string[]; codes: string[] }
export function buildTopicPreviews(savedRows: SavedDimensionRow[], subs: VkmmSubDimension[]): TopicPreview[] {
  return PREFERENCE_TOPICS.map(t => ({ code: t.code, label_hu: t.label_hu, hint_hu: t.hint_hu, ...topicLines(t, savedRows, subs) }))
}

export interface SheetChoice {
  title: string
  intro: string
  topics: string[]                       // kiválasztott témakódok
  ownTexts: Record<string, string>       // témakód → saját szöveg
}
export interface AssembledSheet {
  title: string
  intro: string
  sections: { code: string; label_hu: string; lines: string[]; ownText: string }[]
  shareItems: string[]
  ownTexts: Record<string, string>
  selectedDimensionCodes: string[]
  text: string
}

export function formatSheetDate(d: Date): string {
  return d.toLocaleDateString('hu-HU', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Europe/Budapest' })
}

/** Normalizálja a választást (ismeretlen témakód eldobva, sorrend rögzített, szövegek tisztítva). */
export function normalizeChoice(raw: Partial<SheetChoice>): SheetChoice {
  const picked = new Set((Array.isArray(raw.topics) ? raw.topics : []).filter(c => typeof c === 'string'))
  const topics = TOPIC_CODES.filter(c => picked.has(c))
  const ownTexts: Record<string, string> = {}
  for (const c of topics) { const t = sanitizeOwnText(raw.ownTexts?.[c], SHEET_LIMITS.topicText); if (t) ownTexts[c] = t }
  return {
    title: sanitizeOwnText(raw.title, SHEET_LIMITS.title).replace(/\n+/g, ' ') || 'Munkakörülményeim',
    intro: sanitizeOwnText(raw.intro, SHEET_LIMITS.intro),
    topics,
    ownTexts,
  }
}

/** Összeállítja a megosztható lapot. A `previews` a szerveren mindig az adatbázisból készül. */
export function assembleSheet(choice: Partial<SheetChoice>, previews: TopicPreview[], date: Date = new Date()): AssembledSheet {
  const c = normalizeChoice(choice)
  const sections = c.topics.flatMap(code => {
    const p = previews.find(x => x.code === code)
    if (!p) return []
    const ownText = c.ownTexts[code] ?? ''
    if (!p.lines.length && !ownText) return []
    return [{ code, label_hu: p.label_hu, lines: p.lines, ownText }]
  })
  const out: string[] = [c.title, '']
  if (c.intro) out.push(INTRO_HEADING, ...ownTextLines(c.intro), '')
  for (const s of sections) {
    out.push(s.label_hu, ...s.lines.map(l => `• ${l}`))
    if (s.ownText) out.push(...ownTextLines(s.ownText))
    out.push('')
  }
  out.push(
    `Készült: ${formatSheetDate(date)}, a Védett Karrier rendszerben.`,
    'Ez nem alkalmassági értékelés, nem diagnózis és nem rangsor.',
    'A tartalmat a megosztó maga választotta ki és hagyta jóvá.',
  )
  const selectedDimensionCodes = [...new Set(sections.flatMap(s => previews.find(p => p.code === s.code)?.codes ?? []))]
  return {
    title: c.title,
    intro: c.intro,
    sections,
    shareItems: sections.map(s => s.code),
    ownTexts: Object.fromEntries(sections.filter(s => s.ownText).map(s => [s.code, s.ownText])),
    selectedDimensionCodes,
    text: out.join('\n'),
  }
}

/** Az ékezetektől független, kisbetűs alak a kifejezéskereséshez. */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const SENSITIVE = [
  'diagnozis', 'diagnosztiz', 'autizmus', 'autista', 'asperger', 'adhd', 'figyelemzavar', 'hiperaktiv', 'szorongas', 'depresszi',
  'panikbetegseg', 'bipolar', 'skizofren', 'epilepszi', 'diszlexi', 'diszkalkuli', 'diszgrafi', 'tourette', 'ocd', 'kenyszerbeteg',
  'gyogyszer', 'terapia', 'pszichiat', 'pszicholog', 'bno', 'fogyatekos', 'rokkant', 'megvaltozott munkakepesseg', 'betegseg',
  'korhaz', 'orvos', 'egeszsegi allapot', 'sni',
]
/** Egészségügyi/diagnosztikus kifejezések a saját szövegben (csak figyelmeztetéshez; nem tilt). */
export function detectSensitiveTerms(text: string): string[] {
  const f = fold(text)
  return SENSITIVE.filter(t => new RegExp(`(^|[^a-z])${t}`).test(f))
}

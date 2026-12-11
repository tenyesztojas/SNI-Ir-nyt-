/**
 * Védett Karrier – munkáltatói regisztráció validációja (tiszta modul)
 * F1 – önálló munkáltatói rendszer
 *
 * Adatminimalizálás: csak a szervezet neve, kapcsolattartó e-mail és opcionális
 * HTTPS-weboldal. Nincs adószám, cím, telefonszám vagy befogadási nyilatkozat.
 *
 * A séma `.strict()`: bármilyen további mező (pl. status, owner_user_id) elutasításra
 * kerül, így kliensoldalról státusz vagy tulajdonos nem csempészhető be.
 * A tulajdonost mindig a szerveroldali munkamenet adja.
 */

import { z } from 'zod'

const trimmed = (min: number, max: number) =>
  z.string().trim().min(min).max(max)

export const VkEmployerRegistrationSchema = z
  .object({
    organization_name: trimmed(2, 200),
    contact_email: z.string().trim().toLowerCase().max(254).email(),
    website_url: z
      .string()
      .trim()
      .max(300)
      .url()
      .refine(v => v.startsWith('https://'), { message: 'Csak https:// kezdetű cím adható meg.' })
      .optional()
      .or(z.literal('').transform(() => undefined)),
  })
  .strict()

export type VkEmployerRegistrationInput = z.infer<typeof VkEmployerRegistrationSchema>

export type RegistrationParseResult =
  | { ok: true; data: VkEmployerRegistrationInput }
  | { ok: false; error: string }

const FIELD_LABEL_HU: Record<string, string> = {
  organization_name: 'A szervezet neve 2–200 karakter legyen.',
  contact_email: 'Adj meg érvényes kapcsolattartó e-mail-címet.',
  website_url: 'A weboldal címe https:// kezdetű, érvényes cím legyen.',
}

export function parseVkEmployerRegistration(raw: unknown): RegistrationParseResult {
  const parsed = VkEmployerRegistrationSchema.safeParse(raw)
  if (parsed.success) return { ok: true, data: parsed.data }
  const issue = parsed.error.issues[0]
  if (issue?.code === 'unrecognized_keys') {
    return { ok: false, error: 'Érvénytelen mező a kérésben.' }
  }
  const field = String(issue?.path?.[0] ?? '')
  return { ok: false, error: FIELD_LABEL_HU[field] ?? 'Érvénytelen adat.' }
}

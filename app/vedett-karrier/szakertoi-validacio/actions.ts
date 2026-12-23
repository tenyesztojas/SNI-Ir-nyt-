'use server'
/**
 * F9 – szakértői döntések szerverműveletei (vékony burok a decide.server.ts köré).
 * A felület űrlapjai a POST route handlert (./muvelet) használják: 303-as teljes oldalbetöltés, JavaScript nélkül is működik.
 */
import { redirect } from 'next/navigation'
import { decideCore, bulkDecideCore, reimportCore } from '../../../lib/vedett-karrier/validation/decide.server'

export async function decideAction(form: FormData): Promise<void> { redirect(await decideCore(form)) }
export async function bulkDecideAction(form: FormData): Promise<void> { redirect(await bulkDecideCore(form)) }
export async function reimportAction(form: FormData): Promise<void> { redirect(await reimportCore(form)) }

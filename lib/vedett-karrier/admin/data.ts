/**
 * Védett Karrier – F13/F20 adminfelület: adatlekérés (server-only).
 * A bejelentkezett admin munkamenetével (anon kulcs + süti) olvas, service_role NÉLKÜL: minden lekérés
 * admin-ellenőrzött SECURITY DEFINER függvényen vagy is_admin() RLS-en megy át (fail-closed – nem admin
 * hívónál hiba / üres eredmény). Személyes profiladat (munkaprofil, kompatibilitás, preferencialap) nincs benne.
 */
import { createClient } from '../../supabase/server'
import type { JobRoleReviewRow } from './model'
import type { PilotStatus, PilotSummary } from '../pilot/model'

export interface KarrierOverview {
  generated_at: string
  employers: Record<string, number>
  job_roles: Record<string, number>
  opportunities: Record<string, number>
  moderation_holds: Record<string, number>
  experts: { active: number; inactive: number }
  validation_batches: { code: string; title_hu: string; dataset_id: string; dataset_version: string; status: string; created_at: string; items: number; items_unknown: number; items_decided: number; decisions: Record<string, number> }[]
  reference_imports: { dataset_id: string; dataset_version: string; imported_at: string; counts: Record<string, unknown> }[]
  reference_in_use: { dataset_id: string | null; dataset_version: string | null; job_families: number }[]
  pilots: Record<string, number>
  settings: Record<string, boolean>
  anomalies: Record<string, number>
  audit_24h: number
}

export async function getKarrierOverview(): Promise<KarrierOverview> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_admin_karrier_overview')
  if (error) throw new Error(`getKarrierOverview: ${error.message}`)
  return data as KarrierOverview
}

export async function listJobRoleReview(limit = 200): Promise<JobRoleReviewRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_admin_job_role_review', { p_limit: limit })
  if (error) throw new Error(`listJobRoleReview: ${error.message}`)
  return (data ?? []) as JobRoleReviewRow[]
}

export interface OpportunityReviewRow {
  id: string; title: string; status: 'draft' | 'active' | 'closed'; employer_name: string; employer_status: string; job_role_status: string
  description_hu: string; requirements_hu: string | null; application_method: string; valid_from: string | null; valid_until: string | null
  created_at: string; updated_at: string; hold_reason: string | null; job_role_held: boolean
}
export async function listOpportunityReview(limit = 200): Promise<OpportunityReviewRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_admin_opportunity_review', { p_limit: limit })
  if (error) throw new Error(`listOpportunityReview: ${error.message}`)
  return (data ?? []) as OpportunityReviewRow[]
}

/** W3/F32: hirdetés-bejelentések (a bejelentő azonosítója szándékosan nincs benne). */
export interface OpportunityReportRow {
  id: string; opportunity_id: string; opportunity_title: string; opportunity_status: string; reason: string; details_hu: string | null
  status: 'open' | 'dismissed' | 'actioned'; created_at: string; resolved_at: string | null; resolution_note: string | null; open_for_opportunity: number
}
export async function listOpportunityReports(status: 'open' | 'all' = 'open', limit = 200): Promise<OpportunityReportRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_admin_opportunity_reports', { p_status: status, p_limit: limit })
  if (error) throw new Error(`listOpportunityReports: ${error.message}`)
  return (data ?? []) as OpportunityReportRow[]
}

/** W4/F38: szerveroldali szűrés + lapozás (a mobil adminnézet nem tölt be több száz tételt egyszerre). */
export const OPPORTUNITY_REVIEW_FILTERS = ['moderalando', 'varakozo', 'mind'] as const
export type OpportunityReviewFilter = (typeof OPPORTUNITY_REVIEW_FILTERS)[number]
export const OPPORTUNITY_REVIEW_PAGE_SIZE = 25
export interface OpportunityReviewPageRow extends OpportunityReviewRow { review_requested_at: string | null; review_note: string | null; total_count: number }
export async function listOpportunityReviewPage(filter: OpportunityReviewFilter, page: number, pageSize = OPPORTUNITY_REVIEW_PAGE_SIZE): Promise<{ rows: OpportunityReviewPageRow[]; total: number }> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_admin_opportunity_review_page', { p_filter: filter, p_limit: pageSize, p_offset: Math.max(0, page) * pageSize })
  if (error) throw new Error(`listOpportunityReviewPage: ${error.message}`)
  const rows = (data ?? []) as OpportunityReviewPageRow[]
  return { rows, total: rows.length ? Number(rows[0].total_count) : 0 }
}

/** W4/F35: függő újrabeküldések (admin RLS) – a munkakör-listán a „moderációra vár” jelzéshez. */
export async function listPendingReviewRequests(kind: 'job_role' | 'opportunity'): Promise<Map<string, { requested_at: string; note: string | null }>> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('vk_moderation_review_requests').select('target_id, requested_at, note').eq('target_kind', kind).limit(500)
  if (error) throw new Error(`listPendingReviewRequests: ${error.message}`)
  return new Map((data ?? []).map(r => [r.target_id as string, { requested_at: r.requested_at as string, note: (r.note as string | null) ?? null }]))
}

export interface ExpertRow { user_id: string; email: string; competences: string[]; is_active: boolean; granted_at: string; note: string | null; decisions_n: number; last_decision_at: string | null }
export async function listExperts(): Promise<ExpertRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_admin_list_experts')
  if (error) throw new Error(`listExperts: ${error.message}`)
  return (data ?? []) as ExpertRow[]
}

export interface AuditRow { id: number; actor: string | null; action: string; target_kind: string; target_id: string | null; detail: Record<string, unknown>; created_at: string }
export async function listAdminAudit(opts: { limit?: number; targetKind?: string; targetId?: string } = {}): Promise<AuditRow[]> {
  const supabase = await createClient()
  let q = supabase.from('vk_admin_audit_events').select('id, actor, action, target_kind, target_id, detail, created_at')
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(Math.min(Math.max(opts.limit ?? 200, 1), 500))
  if (opts.targetKind) q = q.eq('target_kind', opts.targetKind)
  if (opts.targetId) q = q.eq('target_id', opts.targetId)
  const { data, error } = await q
  if (error) throw new Error(`listAdminAudit: ${error.message}`)
  return (data ?? []) as AuditRow[]
}

export interface PilotRow {
  id: string; code: string; title_hu: string; status: PilotStatus; starts_at: string; ends_at: string; max_participants: number; max_employers: number
  retention_days: number; created_at: string; status_changed_at: string; row_version: number; status_note: string | null
}
const PILOT_COLS = 'id, code, title_hu, status, starts_at, ends_at, max_participants, max_employers, retention_days, created_at, status_changed_at, row_version, status_note'
export async function listPilots(): Promise<PilotRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('vk_pilot_programs').select(PILOT_COLS).order('created_at', { ascending: false })
  if (error) throw new Error(`listPilots: ${error.message}`)
  return (data ?? []) as PilotRow[]
}
export async function getPilot(id: string): Promise<PilotRow | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('vk_pilot_programs').select(PILOT_COLS).eq('id', id).maybeSingle()
  if (error) throw new Error(`getPilot: ${error.message}`)
  return (data ?? null) as PilotRow | null
}
export interface InvitationRow { id: string; role: 'participant' | 'employer'; expires_at: string; used_at: string | null; revoked_at: string | null; created_at: string }
export async function listPilotInvitations(programId: string): Promise<InvitationRow[]> {
  const supabase = await createClient()
  // a token lenyomata és a beváltó azonosítója szándékosan nincs a lekérésben
  const { data, error } = await supabase.from('vk_pilot_invitations').select('id, role, expires_at, used_at, revoked_at, created_at')
    .eq('program_id', programId).order('created_at', { ascending: false })
  if (error) throw new Error(`listPilotInvitations: ${error.message}`)
  return (data ?? []) as InvitationRow[]
}
export interface ParticipantRow { pseudonym: string; role: 'participant' | 'employer'; joined_at: string; left_at: string | null }
export async function listPilotParticipants(programId: string): Promise<ParticipantRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_pilot_admin_participants', { p_program: programId })
  if (error) throw new Error(`listPilotParticipants: ${error.message}`)
  return (data ?? []) as ParticipantRow[]
}
export async function getPilotSummary(programId: string, minCell: number): Promise<PilotSummary> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_pilot_admin_summary', { p_program: programId, p_min_cell: minCell })
  if (error) throw new Error(`getPilotSummary: ${error.message}`)
  return data as PilotSummary
}


/** F39 – központi üzemmód-kapu adatbázis-állapota (admin-only RPC; titkot nem tartalmaz). Hiány esetén null (régi séma). */
export interface LaunchModeStatus {
  mode: string; stored_mode: string | null; updated_at: string | null; updated_by_label: string | null; reason: string | null
  capabilities: Record<string, boolean>; settings_raw: Record<string, boolean>; settings_effective: Record<string, boolean>
}
export async function getLaunchModeStatus(): Promise<LaunchModeStatus | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_launch_mode_admin_status')
  if (error) return null
  return data as LaunchModeStatus
}

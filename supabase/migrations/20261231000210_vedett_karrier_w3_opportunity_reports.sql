-- =============================================================================
-- Védett Karrier – W3/F32: munkalehetőség bejelentése (moderációs jelzés) + admin moderációs lista.
--
-- ADDITÍV, IDEMPOTENS. Függés: vk_opportunities (Sprint 6 / F1 cutover), 20261229000400_vedett_karrier_admin_pilot
-- (is_admin, vk_admin_audit, vk_admin_audit_events: target_kind 'opportunity').
--
-- - Bejelenteni csak bejelentkezve, csak aktív (nyilvános) lehetőséget lehet; a bejelentő személye a munkáltatónak
--   SOHA, az adminnak sem jelenik meg (az admin lista nem adja vissza). Fióktörléskor a bejelentés megmarad, azonosító nélkül.
-- - Duplikáció-védelem: felhasználónként és lehetőségenként egy nyitott bejelentés (részleges egyedi index) → 'duplicate'.
-- - Sebességkorlát: felhasználónként legfeljebb 5 bejelentés / 24 óra (tranzakciós tanácsadó zárral sorosítva) → 'rate_limited'.
-- - A bejelentés NEM zárol automatikusan semmit: a döntés az adminé (meglévő moderálási zárolás), naplózottan.
-- - Kliensszerepkör a táblához közvetlenül nem fér hozzá; csak a SECURITY DEFINER RPC-k.
-- =============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS public.vk_opportunity_reports (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id   uuid        NOT NULL REFERENCES public.vk_opportunities(id) ON DELETE CASCADE,
  reporter_user_id uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  reason           text        NOT NULL CHECK (reason IN ('misleading', 'discriminatory', 'expired', 'scam', 'personal_data', 'other')),
  details_hu       text        CHECK (details_hu IS NULL OR length(details_hu) <= 1000),
  status           text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  resolved_at      timestamptz,
  resolved_by      uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  resolution_note  text        CHECK (resolution_note IS NULL OR length(resolution_note) <= 500),
  CONSTRAINT vk_opportunity_reports_resolution CHECK ((status = 'open') = (resolved_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS vk_opportunity_reports_open_once ON public.vk_opportunity_reports (opportunity_id, reporter_user_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS vk_opportunity_reports_reporter_idx ON public.vk_opportunity_reports (reporter_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vk_opportunity_reports_status_idx ON public.vk_opportunity_reports (status, created_at DESC);

ALTER TABLE public.vk_opportunity_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_opportunity_reports FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.vk_report_opportunity(p_opportunity uuid, p_reason text, p_details text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid(); n integer; det text := nullif(btrim(coalesce(p_details, '')), ''); rid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('misleading', 'discriminatory', 'expired', 'scam', 'personal_data', 'other') THEN
    RAISE EXCEPTION 'invalid_reason' USING ERRCODE = '22023';
  END IF;
  IF det IS NOT NULL AND length(det) > 1000 THEN RAISE EXCEPTION 'details_too_long' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM vk_opportunities o WHERE o.id = p_opportunity AND o.status = 'active' AND o.legacy_archived_at IS NULL) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vk_opportunity_report:' || uid::text, 0));
  IF EXISTS (SELECT 1 FROM vk_opportunity_reports r WHERE r.opportunity_id = p_opportunity AND r.reporter_user_id = uid AND r.status = 'open') THEN
    RETURN 'duplicate';
  END IF;
  SELECT count(*) INTO n FROM vk_opportunity_reports r WHERE r.reporter_user_id = uid AND r.created_at > now() - interval '24 hours';
  IF n >= 5 THEN RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO vk_opportunity_reports (opportunity_id, reporter_user_id, reason, details_hu)
  VALUES (p_opportunity, uid, p_reason, det)
  ON CONFLICT (opportunity_id, reporter_user_id) WHERE status = 'open' DO NOTHING
  RETURNING id INTO rid;
  RETURN CASE WHEN rid IS NULL THEN 'duplicate' ELSE 'created' END;
END $$;

-- admin: bejelentések listája (a bejelentő azonosítója szándékosan nincs benne)
CREATE OR REPLACE FUNCTION public.vk_admin_opportunity_reports(p_status text DEFAULT 'open', p_limit integer DEFAULT 200)
RETURNS TABLE (id uuid, opportunity_id uuid, opportunity_title text, opportunity_status text, reason text, details_hu text, status text,
  created_at timestamptz, resolved_at timestamptz, resolution_note text, open_for_opportunity bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_admin: csak admin' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT r.id, r.opportunity_id, coalesce(o.title_override_hu, jr.title_hu), o.status, r.reason, r.details_hu, r.status,
    r.created_at, r.resolved_at, r.resolution_note,
    (SELECT count(*) FROM vk_opportunity_reports x WHERE x.opportunity_id = r.opportunity_id AND x.status = 'open')
  FROM vk_opportunity_reports r JOIN vk_opportunities o ON o.id = r.opportunity_id LEFT JOIN vk_job_roles jr ON jr.id = o.job_role_id
  WHERE (p_status IS NULL OR p_status = 'all' OR r.status = p_status)
  ORDER BY (r.status = 'open') DESC, r.created_at DESC, r.id
  LIMIT least(greatest(coalesce(p_limit, 200), 1), 500);
END $$;

CREATE OR REPLACE FUNCTION public.vk_admin_resolve_opportunity_report(p_report uuid, p_status text, p_note text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE cur record;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_admin: csak admin' USING ERRCODE = '42501'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('dismissed', 'actioned') THEN RAISE EXCEPTION 'vk_admin: érvénytelen állapot' USING ERRCODE = 'P0001'; END IF;
  IF p_note IS NOT NULL AND length(p_note) > 500 THEN RAISE EXCEPTION 'vk_admin: túl hosszú megjegyzés' USING ERRCODE = 'P0001'; END IF;
  SELECT r.id, r.status, r.opportunity_id INTO cur FROM vk_opportunity_reports r WHERE r.id = p_report FOR UPDATE;
  IF cur.id IS NULL THEN RAISE EXCEPTION 'vk_admin: ismeretlen elem' USING ERRCODE = 'P0001'; END IF;
  IF cur.status <> 'open' THEN RETURN false; END IF;
  UPDATE vk_opportunity_reports SET status = p_status, resolved_at = now(), resolved_by = auth.uid(),
    resolution_note = nullif(btrim(coalesce(p_note, '')), '') WHERE id = p_report;
  PERFORM vk_admin_audit('report.resolved', 'opportunity', cur.opportunity_id::text, jsonb_build_object('report', p_report, 'status', p_status));
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.vk_report_opportunity(uuid, text, text), public.vk_admin_opportunity_reports(text, integer),
  public.vk_admin_resolve_opportunity_report(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_report_opportunity(uuid, text, text), public.vk_admin_opportunity_reports(text, integer),
  public.vk_admin_resolve_opportunity_report(uuid, text, text) TO authenticated;

COMMIT;

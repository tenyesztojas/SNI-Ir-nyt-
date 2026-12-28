-- =============================================================================
-- Védett Karrier – F13 pilotadminisztráció + F20 egységes adminfelület (ADDITÍV, idempotens)
--
--  • vk_admin_audit_events         – egységes, append-only VK-adminnapló (csak SECURITY DEFINER függvény/trigger írja,
--                                    csak admin olvassa); pilot, meghívó, résztvevő, szakértő, moderálás, export
--  • vk_pilot_programs             – + row_version (optimista konkurenciakezelés), status_note (szüneteltetés/lezárás oka)
--  • vk_pilot_invitations          – megváltoztathatatlansági guard (a felhasznált/visszavont meghívó nem „éleszthető újra”)
--  • vk_pilot_feedback             – + kind ('feedback' | 'bug'), bug_category, severity (strukturált hibajelzés)
--  • vk_pilot_admin_*              – létrehozás, módosítás, állapotváltás (idempotens, verzióellenőrzéssel), meghívó-
--                                    visszavonás, résztvevő eltávolítása (álnéven), adatminimalizált összesítés kis
--                                    elemszám elrejtésével, auditált export
--  • vk_admin_moderation_holds     – munkakör / lehetőség moderálási zárolása: a zárolt elem nem aktiválható (trigger)
--  • vk_admin_* (F20)              – szakértői szerepkör kezelése, munkakör-minőségellenőrzési és lehetőség-moderálási
--                                    nézet (munkáltatói belső megjegyzés nélkül), összesített adminkezdőlap
--
-- Nem módosul: Védett Család, Védett Útvonal, Tenyésztojás; a vk_settings kapuk értéke; a pilot productionben inaktív
-- marad (pilot_enabled zárva → aktiválás a meglévő vk_pilot_set_status szabályai szerint lehetetlen).
-- A pilot-tagság semmilyen jogot nem ad: a jogi (vk_personalization_ok) és munkáltatói (approved) kapuk változatlanok.
-- =============================================================================
BEGIN;

-- ─── 1. egységes adminnapló ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.vk_admin_audit_events (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor       uuid,
  action      text        NOT NULL CHECK (action ~ '^[a-z_]{3,32}\.[a-z_]{3,40}$'),
  target_kind text        NOT NULL CHECK (target_kind IN ('pilot', 'pilot_invitation', 'pilot_participant', 'expert', 'job_role', 'opportunity')),
  target_id   text,
  detail      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vk_admin_audit_events_created_idx ON public.vk_admin_audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS vk_admin_audit_events_target_idx ON public.vk_admin_audit_events (target_kind, target_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.vk_admin_audit_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN RAISE EXCEPTION 'vk_admin_audit: a napló append-only (UPDATE/DELETE tiltott)' USING ERRCODE = '42501'; END $$;
DROP TRIGGER IF EXISTS trg_vk_admin_audit_append_only ON public.vk_admin_audit_events;
CREATE TRIGGER trg_vk_admin_audit_append_only BEFORE UPDATE OR DELETE ON public.vk_admin_audit_events
  FOR EACH ROW EXECUTE FUNCTION public.vk_admin_audit_append_only();

-- belső: naplóbejegyzés (csak más SECURITY DEFINER függvény hívhatja – authenticated NEM)
CREATE OR REPLACE FUNCTION public.vk_admin_audit(p_action text, p_kind text, p_target text, p_detail jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO vk_admin_audit_events (actor, action, target_kind, target_id, detail)
  VALUES (auth.uid(), p_action, p_kind, p_target, coalesce(p_detail, '{}'::jsonb));
$$;

ALTER TABLE public.vk_admin_audit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_admin_audit_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vk_admin_audit_events TO authenticated;
DROP POLICY IF EXISTS vk_admin_audit_read ON public.vk_admin_audit_events;
CREATE POLICY vk_admin_audit_read ON public.vk_admin_audit_events FOR SELECT TO authenticated USING (public.is_admin());

-- ─── 2. pilot: oszlopok, guardok, automatikus napló ──────────────────────────
ALTER TABLE public.vk_pilot_programs ADD COLUMN IF NOT EXISTS row_version integer NOT NULL DEFAULT 1;
ALTER TABLE public.vk_pilot_programs ADD COLUMN IF NOT EXISTS status_note text;
ALTER TABLE public.vk_pilot_programs DROP CONSTRAINT IF EXISTS vk_pilot_programs_status_note_len;
ALTER TABLE public.vk_pilot_programs ADD CONSTRAINT vk_pilot_programs_status_note_len CHECK (status_note IS NULL OR length(status_note) <= 500);

ALTER TABLE public.vk_pilot_feedback ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'feedback';
ALTER TABLE public.vk_pilot_feedback ADD COLUMN IF NOT EXISTS bug_category text;
ALTER TABLE public.vk_pilot_feedback ADD COLUMN IF NOT EXISTS severity text;
ALTER TABLE public.vk_pilot_feedback DROP CONSTRAINT IF EXISTS vk_pilot_feedback_kind_check;
ALTER TABLE public.vk_pilot_feedback ADD CONSTRAINT vk_pilot_feedback_kind_check CHECK (kind IN ('feedback', 'bug'));
ALTER TABLE public.vk_pilot_feedback DROP CONSTRAINT IF EXISTS vk_pilot_feedback_bug_fields;
ALTER TABLE public.vk_pilot_feedback ADD CONSTRAINT vk_pilot_feedback_bug_fields CHECK (
  (kind = 'feedback' AND bug_category IS NULL AND severity IS NULL)
  OR (kind = 'bug' AND bug_category IS NOT NULL AND severity IS NOT NULL AND rating IS NULL   -- NULL-biztos (az IN NULL-ra nem bukik el)
      AND bug_category IN ('nem_mukodik', 'hibas_adat', 'erthetetlen', 'akadalymentesseg', 'lassu', 'egyeb')
      AND severity IN ('low', 'medium', 'high')));
-- az eredeti (névtelen) tartalmi CHECK: hibajelzésnél a strukturált kategória is elég
ALTER TABLE public.vk_pilot_feedback DROP CONSTRAINT IF EXISTS vk_pilot_feedback_check;
ALTER TABLE public.vk_pilot_feedback DROP CONSTRAINT IF EXISTS vk_pilot_feedback_content_check;
ALTER TABLE public.vk_pilot_feedback ADD CONSTRAINT vk_pilot_feedback_content_check
  CHECK (rating IS NOT NULL OR difficulty IS NOT NULL OR comment IS NOT NULL OR bug_category IS NOT NULL);

-- a meghívó rögzített mezői nem változnak; felhasználás / visszavonás csak NULL → érték irányban (nem éleszthető újra)
CREATE OR REPLACE FUNCTION public.vk_pilot_invitation_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.program_id IS DISTINCT FROM OLD.program_id OR NEW.role IS DISTINCT FROM OLD.role OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
     OR (NEW.created_by IS DISTINCT FROM OLD.created_by AND NEW.created_by IS NOT NULL) OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR (OLD.used_at IS NOT NULL AND (NEW.used_at IS DISTINCT FROM OLD.used_at OR NEW.used_by IS DISTINCT FROM OLD.used_by AND NEW.used_by IS NOT NULL))
     OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
    RAISE EXCEPTION 'vk_pilot: a meghívó rögzített mezői nem módosíthatók' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_pilot_invitation_guard ON public.vk_pilot_invitations;
CREATE TRIGGER trg_vk_pilot_invitation_guard BEFORE UPDATE ON public.vk_pilot_invitations
  FOR EACH ROW EXECUTE FUNCTION public.vk_pilot_invitation_guard();

CREATE OR REPLACE FUNCTION public.vk_pilot_program_version()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN NEW.row_version := OLD.row_version + 1; RETURN NEW; END $$;
DROP TRIGGER IF EXISTS trg_vk_pilot_program_version ON public.vk_pilot_programs;
CREATE TRIGGER trg_vk_pilot_program_version BEFORE UPDATE ON public.vk_pilot_programs
  FOR EACH ROW EXECUTE FUNCTION public.vk_pilot_program_version();

-- álnév egy résztvevőhöz (pilotonként eltérő, a felhasználói azonosító nem olvasható ki belőle a felületen)
CREATE OR REPLACE FUNCTION public.vk_pilot_pseudonym(p_program uuid, p_user uuid) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT 'R-' || left(md5(p_program::text || ':' || p_user::text), 10)
$$;

CREATE OR REPLACE FUNCTION public.vk_pilot_audit_program()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE changed text[] := '{}';
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM vk_admin_audit('pilot.created', 'pilot', NEW.id::text, jsonb_build_object('code', NEW.code, 'starts_at', NEW.starts_at, 'ends_at', NEW.ends_at,
      'max_participants', NEW.max_participants, 'max_employers', NEW.max_employers));
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM vk_admin_audit('pilot.status_changed', 'pilot', NEW.id::text, jsonb_build_object('code', NEW.code, 'from', OLD.status, 'to', NEW.status, 'note', NEW.status_note));
  END IF;
  IF NEW.title_hu IS DISTINCT FROM OLD.title_hu THEN changed := changed || 'title_hu'::text; END IF;
  IF NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN changed := changed || 'starts_at'::text; END IF;
  IF NEW.ends_at IS DISTINCT FROM OLD.ends_at THEN changed := changed || 'ends_at'::text; END IF;
  IF NEW.max_participants IS DISTINCT FROM OLD.max_participants THEN changed := changed || 'max_participants'::text; END IF;
  IF NEW.max_employers IS DISTINCT FROM OLD.max_employers THEN changed := changed || 'max_employers'::text; END IF;
  IF NEW.retention_days IS DISTINCT FROM OLD.retention_days THEN changed := changed || 'retention_days'::text; END IF;
  IF cardinality(changed) > 0 THEN
    PERFORM vk_admin_audit('pilot.updated', 'pilot', NEW.id::text, jsonb_build_object('code', NEW.code, 'fields', to_jsonb(changed),
      'max_participants', NEW.max_participants, 'max_employers', NEW.max_employers, 'starts_at', NEW.starts_at, 'ends_at', NEW.ends_at));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_pilot_audit_program ON public.vk_pilot_programs;
CREATE TRIGGER trg_vk_pilot_audit_program AFTER INSERT OR UPDATE ON public.vk_pilot_programs
  FOR EACH ROW EXECUTE FUNCTION public.vk_pilot_audit_program();

CREATE OR REPLACE FUNCTION public.vk_pilot_audit_invitation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM vk_admin_audit('pilot.invitation_created', 'pilot_invitation', NEW.id::text, jsonb_build_object('program_id', NEW.program_id, 'role', NEW.role, 'expires_at', NEW.expires_at));
  ELSIF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN
    PERFORM vk_admin_audit('pilot.invitation_revoked', 'pilot_invitation', NEW.id::text, jsonb_build_object('program_id', NEW.program_id, 'role', NEW.role));
  ELSIF NEW.used_at IS NOT NULL AND OLD.used_at IS NULL THEN
    PERFORM vk_admin_audit('pilot.invitation_redeemed', 'pilot_invitation', NEW.id::text, jsonb_build_object('program_id', NEW.program_id, 'role', NEW.role));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_pilot_audit_invitation ON public.vk_pilot_invitations;
CREATE TRIGGER trg_vk_pilot_audit_invitation AFTER INSERT OR UPDATE ON public.vk_pilot_invitations
  FOR EACH ROW EXECUTE FUNCTION public.vk_pilot_audit_invitation();

CREATE OR REPLACE FUNCTION public.vk_pilot_audit_participant()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM vk_admin_audit('pilot.participant_joined', 'pilot_participant', NEW.program_id::text,
      jsonb_build_object('pseudonym', vk_pilot_pseudonym(NEW.program_id, NEW.user_id), 'role', NEW.role));
  ELSIF NEW.left_at IS NOT NULL AND OLD.left_at IS NULL THEN
    PERFORM vk_admin_audit(CASE WHEN auth.uid() IS DISTINCT FROM NEW.user_id THEN 'pilot.participant_removed' ELSE 'pilot.participant_left' END,
      'pilot_participant', NEW.program_id::text, jsonb_build_object('pseudonym', vk_pilot_pseudonym(NEW.program_id, NEW.user_id), 'role', NEW.role));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_pilot_audit_participant ON public.vk_pilot_participants;
CREATE TRIGGER trg_vk_pilot_audit_participant AFTER INSERT OR UPDATE ON public.vk_pilot_participants
  FOR EACH ROW EXECUTE FUNCTION public.vk_pilot_audit_participant();

-- ─── 3. pilot: admin-RPC-k ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.vk_pilot_admin_create(p_code text, p_title text, p_starts_at timestamptz, p_ends_at timestamptz,
  p_max_participants int, p_max_employers int, p_retention_days int DEFAULT 90) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE pid uuid;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM vk_pilot_programs WHERE code = p_code) THEN
    RAISE EXCEPTION 'vk_pilot: a kód már foglalt' USING ERRCODE = '23505';
  END IF;
  INSERT INTO vk_pilot_programs (code, title_hu, status, starts_at, ends_at, max_participants, max_employers, retention_days, created_by)
  VALUES (p_code, p_title, 'draft', p_starts_at, p_ends_at, p_max_participants, p_max_employers, coalesce(p_retention_days, 90), auth.uid())
  RETURNING id INTO pid;
  RETURN pid;
END $$;

CREATE OR REPLACE FUNCTION public.vk_pilot_admin_update(p_program uuid, p_expected_version int, p_title text, p_starts_at timestamptz,
  p_ends_at timestamptz, p_max_participants int, p_max_employers int, p_retention_days int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prog vk_pilot_programs; np int; ne int; v int;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  SELECT * INTO prog FROM vk_pilot_programs WHERE id = p_program FOR UPDATE;
  IF prog.id IS NULL THEN RAISE EXCEPTION 'vk_pilot: ismeretlen pilot' USING ERRCODE = 'P0001'; END IF;
  IF prog.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'vk_pilot: konkurens módosítás – töltsd újra az oldalt' USING ERRCODE = '40001';
  END IF;
  IF prog.status = 'stopped' THEN RAISE EXCEPTION 'vk_pilot: leállított pilot nem módosítható' USING ERRCODE = 'P0001'; END IF;
  SELECT count(*) FILTER (WHERE role = 'participant'), count(*) FILTER (WHERE role = 'employer') INTO np, ne
    FROM vk_pilot_participants WHERE program_id = p_program AND left_at IS NULL;
  IF p_max_participants < np OR p_max_employers < ne THEN
    RAISE EXCEPTION 'vk_pilot: a korlát nem lehet kisebb a jelenlegi résztvevőszámnál' USING ERRCODE = 'P0001';
  END IF;
  IF prog.status <> 'draft' AND p_ends_at <= now() THEN
    RAISE EXCEPTION 'vk_pilot: futó pilot záró dátuma nem lehet a múltban' USING ERRCODE = 'P0001';
  END IF;
  UPDATE vk_pilot_programs SET title_hu = p_title, starts_at = p_starts_at, ends_at = p_ends_at, max_participants = p_max_participants,
    max_employers = p_max_employers, retention_days = coalesce(p_retention_days, retention_days)
  WHERE id = p_program RETURNING row_version INTO v;
  RETURN v;
END $$;

-- állapotváltás: idempotens (azonos állapot = nincs változás), optimista verzióellenőrzés, a meglévő szabályok újrahasznosítva;
-- lezáráskor a fel nem használt meghívók visszavonásra kerülnek
CREATE OR REPLACE FUNCTION public.vk_pilot_admin_set_status(p_program uuid, p_status text, p_expected_version int, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prog vk_pilot_programs; v int; revoked int := 0;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  IF p_note IS NOT NULL AND length(p_note) > 500 THEN RAISE EXCEPTION 'vk_pilot: a megjegyzés legfeljebb 500 karakter' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO prog FROM vk_pilot_programs WHERE id = p_program FOR UPDATE;
  IF prog.id IS NULL THEN RAISE EXCEPTION 'vk_pilot: ismeretlen pilot' USING ERRCODE = 'P0001'; END IF;
  IF prog.status = p_status THEN
    RETURN jsonb_build_object('status', prog.status, 'changed', false, 'version', prog.row_version);
  END IF;
  IF prog.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'vk_pilot: konkurens módosítás – töltsd újra az oldalt' USING ERRCODE = '40001';
  END IF;
  IF p_status = 'active' AND prog.ends_at <= now() THEN
    RAISE EXCEPTION 'vk_pilot: lejárt időszakú pilot nem aktiválható' USING ERRCODE = 'P0001';
  END IF;
  UPDATE vk_pilot_programs SET status_note = nullif(btrim(coalesce(p_note, '')), '') WHERE id = p_program;
  PERFORM vk_pilot_set_status(p_program, p_status);   -- admin, átmenet, kapuk (pilot_enabled + personal_features_enabled)
  SELECT row_version INTO v FROM vk_pilot_programs WHERE id = p_program;
  IF p_status = 'stopped' THEN
    UPDATE vk_pilot_invitations SET revoked_at = now() WHERE program_id = p_program AND used_at IS NULL AND revoked_at IS NULL;
    GET DIAGNOSTICS revoked = ROW_COUNT;
  END IF;
  RETURN jsonb_build_object('status', p_status, 'changed', true, 'version', v, 'invitations_revoked', revoked);
END $$;

CREATE OR REPLACE FUNCTION public.vk_pilot_admin_revoke_invitation(p_invitation uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE inv vk_pilot_invitations;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  SELECT * INTO inv FROM vk_pilot_invitations WHERE id = p_invitation FOR UPDATE;
  IF inv.id IS NULL THEN RAISE EXCEPTION 'vk_pilot: ismeretlen meghívó' USING ERRCODE = 'P0001'; END IF;
  IF inv.used_at IS NOT NULL THEN RAISE EXCEPTION 'vk_pilot: felhasznált meghívó nem vonható vissza' USING ERRCODE = 'P0001'; END IF;
  IF inv.revoked_at IS NOT NULL THEN RETURN false; END IF;
  UPDATE vk_pilot_invitations SET revoked_at = now() WHERE id = p_invitation;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.vk_pilot_admin_participants(p_program uuid)
RETURNS TABLE (pseudonym text, role text, joined_at timestamptz, left_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT vk_pilot_pseudonym(p.program_id, p.user_id), p.role, p.joined_at, p.left_at
    FROM vk_pilot_participants p WHERE p.program_id = p_program ORDER BY p.joined_at;
END $$;

-- résztvevő eltávolítása (admin): idempotens; a visszajelzések az összesítésben maradnak (megőrzési idő után törlődnek)
CREATE OR REPLACE FUNCTION public.vk_pilot_admin_remove_participant(p_program uuid, p_pseudonym text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid; lft timestamptz;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  SELECT user_id, left_at INTO uid, lft FROM vk_pilot_participants
    WHERE program_id = p_program AND vk_pilot_pseudonym(program_id, user_id) = p_pseudonym FOR UPDATE;
  IF uid IS NULL THEN RAISE EXCEPTION 'vk_pilot: ismeretlen résztvevő' USING ERRCODE = 'P0001'; END IF;
  IF lft IS NOT NULL THEN RETURN false; END IF;
  UPDATE vk_pilot_participants SET left_at = now() WHERE program_id = p_program AND user_id = uid;
  RETURN true;
END $$;

-- adatminimalizált összesítés: csoportonként (oldal × típus) csak k ≥ 3 (alapból 5) elemszám felett; szabad szöveg soha
CREATE OR REPLACE FUNCTION public.vk_pilot__summary(p_program uuid, p_min_cell int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k int := greatest(coalesce(p_min_cell, 5), 3); r jsonb;
BEGIN
  SELECT jsonb_build_object(
    'min_cell', k,
    'feedback_total', (SELECT CASE WHEN count(*) >= k THEN to_jsonb(count(*)) ELSE to_jsonb('<' || k) END FROM vk_pilot_feedback WHERE program_id = p_program AND kind = 'feedback'),
    'bug_total', (SELECT CASE WHEN count(*) >= k THEN to_jsonb(count(*)) ELSE to_jsonb('<' || k) END FROM vk_pilot_feedback WHERE program_id = p_program AND kind = 'bug'),
    'feedback_by_page', (SELECT coalesce(jsonb_object_agg(page_key, x), '{}'::jsonb) FROM (
        SELECT page_key, CASE WHEN count(*) < k THEN jsonb_build_object('suppressed', true) ELSE jsonb_build_object(
          'n', count(*),
          'rating_avg', CASE WHEN count(rating) >= k THEN round(avg(rating)::numeric, 2) END,
          'rating_n', CASE WHEN count(rating) >= k THEN count(rating) END,
          'difficulty', jsonb_build_object('none', count(*) FILTER (WHERE difficulty = 'none'), 'some', count(*) FILTER (WHERE difficulty = 'some'), 'major', count(*) FILTER (WHERE difficulty = 'major')),
          'comments_n', count(comment)) END AS x
        FROM vk_pilot_feedback WHERE program_id = p_program AND kind = 'feedback' GROUP BY page_key) s),
    'bugs_by_page', (SELECT coalesce(jsonb_object_agg(page_key, x), '{}'::jsonb) FROM (
        SELECT page_key, CASE WHEN count(*) < k THEN jsonb_build_object('suppressed', true) ELSE jsonb_build_object(
          'n', count(*),
          'severity', jsonb_build_object('low', count(*) FILTER (WHERE severity = 'low'), 'medium', count(*) FILTER (WHERE severity = 'medium'), 'high', count(*) FILTER (WHERE severity = 'high')),
          'category', (SELECT jsonb_object_agg(c, n) FROM (SELECT bug_category c, count(*) n FROM vk_pilot_feedback f2
                         WHERE f2.program_id = p_program AND f2.kind = 'bug' AND f2.page_key = f1.page_key GROUP BY bug_category) cc),
          'comments_n', count(comment)) END AS x
        FROM vk_pilot_feedback f1 WHERE program_id = p_program AND kind = 'bug' GROUP BY page_key) s)
  ) INTO r;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.vk_pilot__summary(uuid, int) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.vk_pilot__counts(p_program uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'program', (SELECT jsonb_build_object('code', code, 'status', status, 'starts_at', starts_at, 'ends_at', ends_at, 'max_participants', max_participants,
                  'max_employers', max_employers, 'retention_days', retention_days) FROM vk_pilot_programs WHERE id = p_program),
    'participants_active', (SELECT count(*) FROM vk_pilot_participants WHERE program_id = p_program AND role = 'participant' AND left_at IS NULL),
    'employers_active', (SELECT count(*) FROM vk_pilot_participants WHERE program_id = p_program AND role = 'employer' AND left_at IS NULL),
    'left', (SELECT count(*) FROM vk_pilot_participants WHERE program_id = p_program AND left_at IS NOT NULL),
    'invitations', (SELECT jsonb_build_object('total', count(*), 'used', count(used_at), 'revoked', count(revoked_at),
        'expired_unused', count(*) FILTER (WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at < now()),
        'open', count(*) FILTER (WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at >= now())) FROM vk_pilot_invitations WHERE program_id = p_program))
$$;
REVOKE ALL ON FUNCTION public.vk_pilot__counts(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.vk_pilot_admin_summary(p_program uuid, p_min_cell int DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  RETURN vk_pilot__counts(p_program) || vk_pilot__summary(p_program, p_min_cell);
END $$;

CREATE OR REPLACE FUNCTION public.vk_pilot_admin_export(p_program uuid, p_min_cell int DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM vk_pilot_programs WHERE id = p_program) THEN RAISE EXCEPTION 'vk_pilot: ismeretlen pilot' USING ERRCODE = 'P0001'; END IF;
  r := vk_pilot__counts(p_program) || vk_pilot__summary(p_program, p_min_cell)
       || jsonb_build_object('exported_at', now(), 'note', 'összesített adat; személyazonosító és szabad szöveg nincs benne; kis elemszámú csoportok elrejtve');
  PERFORM vk_admin_audit('pilot.exported', 'pilot', p_program::text, jsonb_build_object('min_cell', r->'min_cell'));
  RETURN r;
END $$;

-- a korábbi export is a kis elemszámot elrejtő összesítést adja (ugyanazok a kulcsok + feedback_by_page elrejtéssel)
CREATE OR REPLACE FUNCTION public.vk_pilot_export(p_program uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  RETURN vk_pilot__counts(p_program) || vk_pilot__summary(p_program, 5)
    || jsonb_build_object('note', 'összesített adat; személyazonosító és szabad szöveg nincs benne; kis elemszámú csoportok elrejtve');
END $$;

-- résztvevő: saját pilotjai (cím, állapot, időszak) – csak a sajátja
CREATE OR REPLACE FUNCTION public.vk_pilot_my_programs()
RETURNS TABLE (program_id uuid, title_hu text, status text, starts_at timestamptz, ends_at timestamptz, role text, joined_at timestamptz, left_at timestamptz, is_active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.title_hu, p.status, p.starts_at, p.ends_at, pp.role, pp.joined_at, pp.left_at, vk_pilot_is_active(p.id)
  FROM vk_pilot_participants pp JOIN vk_pilot_programs p ON p.id = pp.program_id
  WHERE pp.user_id = auth.uid() ORDER BY pp.joined_at DESC
$$;

-- ─── 4. moderálás: munkakör / lehetőség zárolása ──────────────────────────────
CREATE TABLE IF NOT EXISTS public.vk_admin_moderation_holds (
  target_kind text        NOT NULL CHECK (target_kind IN ('job_role', 'opportunity')),
  target_id   uuid        NOT NULL,
  reason      text        NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 1000),
  created_by  uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (target_kind, target_id)
);
ALTER TABLE public.vk_admin_moderation_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_admin_moderation_holds FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vk_admin_moderation_holds TO authenticated;
DROP POLICY IF EXISTS vk_mod_holds_admin_read ON public.vk_admin_moderation_holds;
CREATE POLICY vk_mod_holds_admin_read ON public.vk_admin_moderation_holds FOR SELECT TO authenticated USING (public.is_admin());
-- a munkáltató látja a saját elemére vonatkozó zárolást és annak okát
DROP POLICY IF EXISTS vk_mod_holds_owner_read ON public.vk_admin_moderation_holds;
CREATE POLICY vk_mod_holds_owner_read ON public.vk_admin_moderation_holds FOR SELECT TO authenticated USING (
  (target_kind = 'job_role' AND target_id IN (SELECT jr.id FROM public.vk_job_roles jr JOIN public.vk_employers e ON e.id = jr.vk_employer_id WHERE e.owner_user_id = (SELECT auth.uid())))
  OR (target_kind = 'opportunity' AND target_id IN (SELECT o.id FROM public.vk_opportunities o JOIN public.vk_employers e ON e.id = o.vk_employer_id WHERE e.owner_user_id = (SELECT auth.uid()))));

CREATE OR REPLACE FUNCTION public.vk_moderation_hold_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE held boolean; jr uuid;
BEGIN
  IF NEW.status <> 'active' OR (TG_OP = 'UPDATE' AND OLD.status = 'active') THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'vk_job_roles' THEN
    held := EXISTS (SELECT 1 FROM vk_admin_moderation_holds h WHERE h.target_kind = 'job_role' AND h.target_id = NEW.id);
  ELSE
    jr := (to_jsonb(NEW) ->> 'job_role_id')::uuid;
    held := EXISTS (SELECT 1 FROM vk_admin_moderation_holds h WHERE (h.target_kind = 'opportunity' AND h.target_id = NEW.id) OR (h.target_kind = 'job_role' AND h.target_id = jr));
  END IF;
  IF held THEN
    RAISE EXCEPTION 'vk_moderation: az elem moderálás alatt áll, nem tehető közzé' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_job_roles_moderation_hold ON public.vk_job_roles;
CREATE TRIGGER trg_vk_job_roles_moderation_hold BEFORE INSERT OR UPDATE OF status ON public.vk_job_roles
  FOR EACH ROW EXECUTE FUNCTION public.vk_moderation_hold_guard();
DROP TRIGGER IF EXISTS trg_vk_opportunities_moderation_hold ON public.vk_opportunities;
CREATE TRIGGER trg_vk_opportunities_moderation_hold BEFORE INSERT OR UPDATE OF status ON public.vk_opportunities
  FOR EACH ROW EXECUTE FUNCTION public.vk_moderation_hold_guard();

-- zárolás: idempotens (már zárolt → false); a nyilvános elem piszkozatba kerül (munkakörnél a hozzá tartozó lehetőségek is)
CREATE OR REPLACE FUNCTION public.vk_admin_moderation_hold(p_kind text, p_target uuid, p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int; unpub int := 0; x int;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_moderation: csak admin' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('job_role', 'opportunity') THEN RAISE EXCEPTION 'vk_moderation: ismeretlen elemtípus' USING ERRCODE = 'P0001'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RAISE EXCEPTION 'vk_moderation: legalább 10 karakteres indoklás szükséges' USING ERRCODE = 'P0001'; END IF;
  IF p_kind = 'job_role' THEN
    PERFORM 1 FROM vk_job_roles WHERE id = p_target AND vk_employer_id IS NOT NULL FOR UPDATE;
  ELSE
    PERFORM 1 FROM vk_opportunities WHERE id = p_target AND vk_employer_id IS NOT NULL FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'vk_moderation: ismeretlen elem' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO vk_admin_moderation_holds (target_kind, target_id, reason, created_by) VALUES (p_kind, p_target, btrim(p_reason), auth.uid())
  ON CONFLICT (target_kind, target_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN false; END IF;
  IF p_kind = 'job_role' THEN
    UPDATE vk_job_roles SET status = 'draft' WHERE id = p_target AND status = 'active'; GET DIAGNOSTICS unpub = ROW_COUNT;
    UPDATE vk_opportunities SET status = 'draft' WHERE job_role_id = p_target AND status = 'active'; GET DIAGNOSTICS x = ROW_COUNT; unpub := unpub + x;
  ELSE
    UPDATE vk_opportunities SET status = 'draft' WHERE id = p_target AND status = 'active'; GET DIAGNOSTICS unpub = ROW_COUNT;
  END IF;
  PERFORM vk_admin_audit('moderation.hold', p_kind, p_target::text, jsonb_build_object('reason', btrim(p_reason), 'unpublished', unpub));
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.vk_admin_moderation_release(p_kind text, p_target uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_moderation: csak admin' USING ERRCODE = '42501'; END IF;
  DELETE FROM vk_admin_moderation_holds WHERE target_kind = p_kind AND target_id = p_target;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN false; END IF;
  PERFORM vk_admin_audit('moderation.release', p_kind, p_target::text, '{}'::jsonb);
  RETURN true;
END $$;

-- munkakör-minőségellenőrzési nézet: tartalom + környezeti értékek (munkáltatói belső megjegyzés NÉLKÜL)
CREATE OR REPLACE FUNCTION public.vk_admin_job_role_review(p_limit int DEFAULT 200)
RETURNS TABLE (id uuid, title_hu text, status text, job_family_slug text, employer_name text, employer_status text, profile_completion_pct smallint,
  description_len int, has_summary boolean, main_tasks_n int, created_at timestamptz, updated_at timestamptz, published_at timestamptz,
  env jsonb, unknown_codes text[], hold_reason text, active_opportunities int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_admin: csak admin' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT jr.id, jr.title_hu, jr.status, jr.job_family_slug, e.organization_name, e.status, jr.profile_completion_pct,
    coalesce(length(jr.description_hu), 0), (jr.summary_hu IS NOT NULL AND length(btrim(jr.summary_hu)) > 0),
    CASE WHEN jsonb_typeof(jr.main_tasks_json) = 'array' THEN jsonb_array_length(jr.main_tasks_json) ELSE 0 END,
    jr.created_at, jr.updated_at, jr.published_at,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('sub_dimension_code', v.sub_dimension_code, 'ordinal_value', v.ordinal_value,
        'categorical_value', v.categorical_value, 'boolean_value', v.boolean_value, 'frequency_value', v.frequency_value,
        'data_source', v.data_source, 'public_context_note', CASE WHEN v.public_context_note IS NULL THEN NULL ELSE 'x' END)), '[]'::jsonb)
       FROM job_role_env_values v WHERE v.job_role_id = jr.id),
    (SELECT coalesce(array_agg(u.sub_dimension_code ORDER BY u.sub_dimension_code), '{}') FROM vk_job_role_env_unknowns u WHERE u.job_role_id = jr.id),
    (SELECT h.reason FROM vk_admin_moderation_holds h WHERE h.target_kind = 'job_role' AND h.target_id = jr.id),
    (SELECT count(*)::int FROM vk_opportunities o WHERE o.job_role_id = jr.id AND o.status = 'active')
  FROM vk_job_roles jr JOIN vk_employers e ON e.id = jr.vk_employer_id
  WHERE jr.legacy_archived_at IS NULL
  ORDER BY (jr.status = 'active') DESC, jr.updated_at DESC
  LIMIT least(greatest(coalesce(p_limit, 200), 1), 500);
END $$;

-- lehetőség-moderálási nézet (kapcsolattartó személy neve nélkül)
CREATE OR REPLACE FUNCTION public.vk_admin_opportunity_review(p_limit int DEFAULT 200)
RETURNS TABLE (id uuid, title text, status text, employer_name text, employer_status text, job_role_status text, description_hu text, requirements_hu text,
  application_method text, valid_from date, valid_until date, created_at timestamptz, updated_at timestamptz, hold_reason text, job_role_held boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_admin: csak admin' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT o.id, coalesce(o.title_override_hu, jr.title_hu), o.status, e.organization_name, e.status, jr.status, o.description_hu, o.requirements_hu,
    o.application_method, o.valid_from, o.valid_until, o.created_at, o.updated_at,
    (SELECT h.reason FROM vk_admin_moderation_holds h WHERE h.target_kind = 'opportunity' AND h.target_id = o.id),
    EXISTS (SELECT 1 FROM vk_admin_moderation_holds h WHERE h.target_kind = 'job_role' AND h.target_id = o.job_role_id)
  FROM vk_opportunities o JOIN vk_employers e ON e.id = o.vk_employer_id JOIN vk_job_roles jr ON jr.id = o.job_role_id
  WHERE o.legacy_archived_at IS NULL
  ORDER BY (o.status = 'active') DESC, o.updated_at DESC
  LIMIT least(greatest(coalesce(p_limit, 200), 1), 500);
END $$;

-- ─── 5. szakértői szerepkör kezelése ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.vk_admin_grant_expert(p_email text, p_competences text[], p_note text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_admin: csak admin' USING ERRCODE = '42501'; END IF;
  IF p_competences IS NULL OR cardinality(p_competences) = 0
     OR NOT (p_competences <@ ARRAY['environment','skills','ergonomics','labour_market','accessibility']::text[]) THEN
    RAISE EXCEPTION 'vk_admin: legalább egy érvényes kompetencia szükséges' USING ERRCODE = 'P0001';
  END IF;
  SELECT id INTO uid FROM auth.users WHERE lower(email) = lower(btrim(coalesce(p_email, ''))) LIMIT 1;
  IF uid IS NULL THEN RAISE EXCEPTION 'vk_admin: nincs ilyen regisztrált felhasználó' USING ERRCODE = 'P0001'; END IF;
  IF uid = auth.uid() THEN RAISE EXCEPTION 'vk_admin: saját magadnak nem adhatsz szakértői szerepkört' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO vk_validation_experts (user_id, competences, is_active, granted_by, granted_at, note)
  VALUES (uid, p_competences, true, auth.uid(), now(), nullif(btrim(coalesce(p_note, '')), ''))
  ON CONFLICT (user_id) DO UPDATE SET competences = EXCLUDED.competences, is_active = true, granted_by = EXCLUDED.granted_by,
    granted_at = CASE WHEN vk_validation_experts.is_active THEN vk_validation_experts.granted_at ELSE now() END, note = EXCLUDED.note;
  RETURN uid;
END $$;

CREATE OR REPLACE FUNCTION public.vk_admin_set_expert_active(p_user uuid, p_active boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE cur boolean;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_admin: csak admin' USING ERRCODE = '42501'; END IF;
  SELECT is_active INTO cur FROM vk_validation_experts WHERE user_id = p_user FOR UPDATE;
  IF cur IS NULL THEN RAISE EXCEPTION 'vk_admin: ismeretlen szakértő' USING ERRCODE = 'P0001'; END IF;
  IF p_active AND p_user = auth.uid() THEN RAISE EXCEPTION 'vk_admin: saját magadnak nem adhatsz szakértői szerepkört' USING ERRCODE = 'P0001'; END IF;
  IF cur = p_active THEN RETURN false; END IF;
  UPDATE vk_validation_experts SET is_active = p_active, granted_by = CASE WHEN p_active THEN auth.uid() ELSE granted_by END,
    granted_at = CASE WHEN p_active THEN now() ELSE granted_at END WHERE user_id = p_user;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.vk_admin_list_experts()
RETURNS TABLE (user_id uuid, email text, competences text[], is_active boolean, granted_at timestamptz, note text, decisions_n bigint, last_decision_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_admin: csak admin' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT x.user_id, u.email::text, x.competences, x.is_active, x.granted_at, x.note,
    (SELECT count(*) FROM vk_validation_decisions d WHERE d.expert_user_id = x.user_id),
    (SELECT max(d.created_at) FROM vk_validation_decisions d WHERE d.expert_user_id = x.user_id)
  FROM vk_validation_experts x JOIN auth.users u ON u.id = x.user_id
  ORDER BY x.is_active DESC, x.granted_at DESC;
END $$;

CREATE OR REPLACE FUNCTION public.vk_admin_audit_expert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM vk_admin_audit('expert.granted', 'expert', NEW.user_id::text, jsonb_build_object('competences', to_jsonb(NEW.competences)));
  ELSIF NEW.is_active AND NOT OLD.is_active THEN
    PERFORM vk_admin_audit('expert.reactivated', 'expert', NEW.user_id::text, jsonb_build_object('competences', to_jsonb(NEW.competences)));
  ELSIF NOT NEW.is_active AND OLD.is_active THEN
    PERFORM vk_admin_audit('expert.deactivated', 'expert', NEW.user_id::text, '{}'::jsonb);
  ELSIF NEW.competences IS DISTINCT FROM OLD.competences OR NEW.note IS DISTINCT FROM OLD.note THEN
    PERFORM vk_admin_audit('expert.updated', 'expert', NEW.user_id::text, jsonb_build_object('competences', to_jsonb(NEW.competences)));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_admin_audit_expert ON public.vk_validation_experts;
CREATE TRIGGER trg_vk_admin_audit_expert AFTER INSERT OR UPDATE ON public.vk_validation_experts
  FOR EACH ROW EXECUTE FUNCTION public.vk_admin_audit_expert();

-- ─── 6. összesített adminkezdőlap (csak darabszámok; személyes profiladat nincs) ──
CREATE OR REPLACE FUNCTION public.vk_admin_karrier_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_admin: csak admin' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object(
    'generated_at', now(),
    'employers', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) n FROM vk_employers GROUP BY status) s),
    'job_roles', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) n FROM vk_job_roles WHERE legacy_archived_at IS NULL GROUP BY status) s),
    'opportunities', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) n FROM vk_opportunities WHERE legacy_archived_at IS NULL GROUP BY status) s),
    'moderation_holds', (SELECT coalesce(jsonb_object_agg(target_kind, n), '{}'::jsonb) FROM (SELECT target_kind, count(*) n FROM vk_admin_moderation_holds GROUP BY target_kind) s),
    'experts', jsonb_build_object('active', (SELECT count(*) FROM vk_validation_experts WHERE is_active), 'inactive', (SELECT count(*) FROM vk_validation_experts WHERE NOT is_active)),
    'validation_batches', (SELECT coalesce(jsonb_agg(b ORDER BY b->>'created_at' DESC), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('code', vb.code, 'title_hu', vb.title_hu, 'dataset_id', vb.dataset_id, 'dataset_version', vb.dataset_version, 'status', vb.status,
          'created_at', vb.created_at,
          'items', (SELECT count(*) FROM vk_validation_items i WHERE i.batch_id = vb.id),
          'items_unknown', (SELECT count(*) FROM vk_validation_items i WHERE i.batch_id = vb.id AND i.data_status = 'unknown'),
          'items_decided', (SELECT count(DISTINCT d.item_id) FROM vk_validation_decisions d JOIN vk_validation_items i ON i.id = d.item_id WHERE i.batch_id = vb.id),
          'decisions', (SELECT coalesce(jsonb_object_agg(decision, n), '{}'::jsonb) FROM (
              SELECT c.decision, count(*) n FROM vk_validation_current_decisions c JOIN vk_validation_items i ON i.id = c.item_id WHERE i.batch_id = vb.id GROUP BY c.decision) dd)) b
        FROM vk_validation_batches vb) s),
    'reference_imports', (SELECT coalesce(jsonb_agg(jsonb_build_object('dataset_id', dataset_id, 'dataset_version', dataset_version, 'imported_at', imported_at, 'counts', counts)
        ORDER BY imported_at DESC), '[]'::jsonb) FROM (SELECT * FROM vk_reference_import_log ORDER BY imported_at DESC LIMIT 20) l),
    'reference_in_use', (SELECT coalesce(jsonb_agg(jsonb_build_object('dataset_id', dataset_id, 'dataset_version', dataset_version, 'job_families', n)), '[]'::jsonb) FROM (
        SELECT dataset_id, dataset_version, count(*) n FROM job_family_env_profile GROUP BY dataset_id, dataset_version) s),
    'pilots', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) n FROM vk_pilot_programs GROUP BY status) s),
    'settings', (SELECT coalesce(jsonb_object_agg(key, enabled), '{}'::jsonb) FROM vk_settings),
    'anomalies', jsonb_build_object(
      'active_pilot_gate_closed', (SELECT count(*) FROM vk_pilot_programs WHERE status = 'active' AND NOT (vk_setting_enabled('pilot_enabled') AND vk_setting_enabled('personal_features_enabled'))),
      'active_pilot_expired', (SELECT count(*) FROM vk_pilot_programs WHERE status = 'active' AND ends_at < now()),
      'active_roles_unapproved_employer', (SELECT count(*) FROM vk_job_roles jr JOIN vk_employers e ON e.id = jr.vk_employer_id WHERE jr.status = 'active' AND e.status <> 'approved'),
      'active_opportunities_unapproved_employer', (SELECT count(*) FROM vk_opportunities o JOIN vk_employers e ON e.id = o.vk_employer_id WHERE o.status = 'active' AND e.status <> 'approved'),
      'active_roles_low_completion', (SELECT count(*) FROM vk_job_roles WHERE status = 'active' AND legacy_archived_at IS NULL AND profile_completion_pct < 80),
      'held_but_active', (SELECT count(*) FROM vk_admin_moderation_holds h WHERE
          (h.target_kind = 'job_role' AND EXISTS (SELECT 1 FROM vk_job_roles jr WHERE jr.id = h.target_id AND jr.status = 'active'))
       OR (h.target_kind = 'opportunity' AND EXISTS (SELECT 1 FROM vk_opportunities o WHERE o.id = h.target_id AND o.status = 'active'))),
      'pending_employers_over_7d', (SELECT count(*) FROM vk_employers WHERE status = 'pending' AND created_at < now() - interval '7 days')),
    'audit_24h', (SELECT count(*) FROM vk_admin_audit_events WHERE created_at > now() - interval '24 hours')
      + (SELECT count(*) FROM vk_employer_status_events WHERE created_at > now() - interval '24 hours')
  ) INTO r;
  RETURN r;
END $$;

-- ─── jogosultságok ───────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.vk_admin_audit(text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vk_pilot_pseudonym(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION
  public.vk_pilot_admin_create(text, text, timestamptz, timestamptz, int, int, int),
  public.vk_pilot_admin_update(uuid, int, text, timestamptz, timestamptz, int, int, int),
  public.vk_pilot_admin_set_status(uuid, text, int, text),
  public.vk_pilot_admin_revoke_invitation(uuid),
  public.vk_pilot_admin_participants(uuid),
  public.vk_pilot_admin_remove_participant(uuid, text),
  public.vk_pilot_admin_summary(uuid, int),
  public.vk_pilot_admin_export(uuid, int),
  public.vk_pilot_my_programs(),
  public.vk_admin_moderation_hold(text, uuid, text),
  public.vk_admin_moderation_release(text, uuid),
  public.vk_admin_job_role_review(int),
  public.vk_admin_opportunity_review(int),
  public.vk_admin_grant_expert(text, text[], text),
  public.vk_admin_set_expert_active(uuid, boolean),
  public.vk_admin_list_experts(),
  public.vk_admin_karrier_overview()
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.vk_pilot_admin_create(text, text, timestamptz, timestamptz, int, int, int),
  public.vk_pilot_admin_update(uuid, int, text, timestamptz, timestamptz, int, int, int),
  public.vk_pilot_admin_set_status(uuid, text, int, text),
  public.vk_pilot_admin_revoke_invitation(uuid),
  public.vk_pilot_admin_participants(uuid),
  public.vk_pilot_admin_remove_participant(uuid, text),
  public.vk_pilot_admin_summary(uuid, int),
  public.vk_pilot_admin_export(uuid, int),
  public.vk_pilot_my_programs(),
  public.vk_admin_moderation_hold(text, uuid, text),
  public.vk_admin_moderation_release(text, uuid),
  public.vk_admin_job_role_review(int),
  public.vk_admin_opportunity_review(int),
  public.vk_admin_grant_expert(text, text[], text),
  public.vk_admin_set_expert_active(uuid, boolean),
  public.vk_admin_list_experts(),
  public.vk_admin_karrier_overview()
TO authenticated;

COMMIT;

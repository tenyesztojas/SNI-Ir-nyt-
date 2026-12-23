-- =============================================================================
-- Védett Karrier – F13 meghívásos pilot technikai infrastruktúra (ADDITÍV, alapértelmezésben INAKTÍV)
--  • vk_pilot_programs: piszkozat → aktív → szüneteltetett / leállított; résztvevői és munkáltatói korlát, időtartam
--  • aktiválás CSAK ha a 'pilot_enabled' ÉS a meglévő 'personal_features_enabled' kapcsoló nyitott (productionben zárt)
--  • vk_pilot_invitations: egyszer használható, lejáró meghívó; csak a token SHA-256 lenyomata tárolódik
--  • vk_pilot_participants: beváltott meghívók (korlátok kikényszerítve, versenyhelyzet ellen zárolással)
--  • vk_pilot_feedback: minimális visszajelzés (1–5 értékelés, nehézség, max. 500 karakter) – csak aktív pilot résztvevője;
--    nincs külső analitika; törlés: vk_pilot_purge_feedback (a pilot vége + megőrzési napok után)
--  • vk_pilot_metrics / vk_pilot_export: csak összesített, személyazonosító nélküli adat, csak adminnak
-- =============================================================================
BEGIN;

ALTER TABLE public.vk_settings DROP CONSTRAINT IF EXISTS vk_settings_key_check;
ALTER TABLE public.vk_settings ADD CONSTRAINT vk_settings_key_check CHECK (key IN ('personal_features_enabled', 'employer_registration_enabled', 'pilot_enabled'));

CREATE TABLE IF NOT EXISTS public.vk_pilot_programs (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  code              text        NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{2,40}$'),
  title_hu          text        NOT NULL CHECK (length(title_hu) BETWEEN 3 AND 200),
  status            text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'stopped')),
  starts_at         timestamptz NOT NULL,
  ends_at           timestamptz NOT NULL,
  max_participants  integer     NOT NULL CHECK (max_participants BETWEEN 1 AND 500),
  max_employers     integer     NOT NULL CHECK (max_employers BETWEEN 0 AND 100),
  retention_days    integer     NOT NULL DEFAULT 90 CHECK (retention_days BETWEEN 1 AND 365),
  created_by        uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '180 days')
);

CREATE TABLE IF NOT EXISTS public.vk_pilot_invitations (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id  uuid        NOT NULL REFERENCES public.vk_pilot_programs(id) ON DELETE CASCADE,
  role        text        NOT NULL CHECK (role IN ('participant', 'employer')),
  token_hash  text        NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at  timestamptz NOT NULL,
  used_by     uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  used_at     timestamptz,
  revoked_at  timestamptz,
  created_by  uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.vk_pilot_participants (
  program_id  uuid        NOT NULL REFERENCES public.vk_pilot_programs(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role        text        NOT NULL CHECK (role IN ('participant', 'employer')),
  joined_at   timestamptz NOT NULL DEFAULT now(),
  left_at     timestamptz,
  PRIMARY KEY (program_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.vk_pilot_feedback (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program_id  uuid        NOT NULL REFERENCES public.vk_pilot_programs(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  page_key    text        NOT NULL CHECK (page_key IN ('munkaprofil', 'kompatibilitas', 'karrieriranytu', 'munkaltato_varazslo', 'szakertoi_validacio', 'altalanos')),
  rating      smallint    CHECK (rating BETWEEN 1 AND 5),
  difficulty  text        CHECK (difficulty IN ('none', 'some', 'major')),
  comment     text        CHECK (comment IS NULL OR length(comment) <= 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (rating IS NOT NULL OR difficulty IS NOT NULL OR comment IS NOT NULL)
);

CREATE OR REPLACE FUNCTION public.vk_pilot_is_active(p_program uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM vk_pilot_programs p WHERE p.id = p_program AND p.status = 'active' AND now() BETWEEN p.starts_at AND p.ends_at)
     AND vk_setting_enabled('pilot_enabled') AND vk_setting_enabled('personal_features_enabled')
$$;

-- admin: állapotváltás (aktiválás csak nyitott kapukkal; leállított pilot nem indítható újra)
CREATE OR REPLACE FUNCTION public.vk_pilot_set_status(p_program uuid, p_status text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE cur text;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  SELECT status INTO cur FROM vk_pilot_programs WHERE id = p_program FOR UPDATE;
  IF cur IS NULL THEN RAISE EXCEPTION 'vk_pilot: ismeretlen pilot' USING ERRCODE = 'P0001'; END IF;
  IF cur = 'stopped' THEN RAISE EXCEPTION 'vk_pilot: leállított pilot nem módosítható' USING ERRCODE = 'P0001'; END IF;
  IF p_status NOT IN ('active', 'paused', 'stopped') THEN RAISE EXCEPTION 'vk_pilot: érvénytelen állapot' USING ERRCODE = 'P0001'; END IF;
  IF p_status = 'active' AND NOT (vk_setting_enabled('pilot_enabled') AND vk_setting_enabled('personal_features_enabled')) THEN
    RAISE EXCEPTION 'vk_pilot: a pilot- és a jogi funkciókapu zárva – aktiválás nem lehetséges' USING ERRCODE = 'P0001';
  END IF;
  UPDATE vk_pilot_programs SET status = p_status, status_changed_at = now() WHERE id = p_program;
  RETURN p_status;
END $$;

-- admin: meghívó (a nyers token csak itt, egyszer tér vissza)
CREATE OR REPLACE FUNCTION public.vk_pilot_create_invitation(p_program uuid, p_role text, p_ttl_days int DEFAULT 14) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE tok text;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  IF p_ttl_days NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'vk_pilot: a lejárat 1–60 nap' USING ERRCODE = 'P0001'; END IF;
  IF NOT EXISTS (SELECT 1 FROM vk_pilot_programs WHERE id = p_program AND status IN ('draft', 'active', 'paused')) THEN
    RAISE EXCEPTION 'vk_pilot: a pilot nem fogad meghívót' USING ERRCODE = 'P0001';
  END IF;
  tok := encode(gen_random_bytes(32), 'hex');
  INSERT INTO vk_pilot_invitations (program_id, role, token_hash, expires_at, created_by)
  VALUES (p_program, p_role, encode(digest(tok, 'sha256'), 'hex'), now() + make_interval(days => p_ttl_days), auth.uid());
  RETURN tok;
END $$;

-- résztvevő: meghívó beváltása (aktív pilot, lejárat, egyszeri használat, korlátok)
CREATE OR REPLACE FUNCTION public.vk_pilot_redeem(p_token text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE inv vk_pilot_invitations; prog vk_pilot_programs; n int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'vk_pilot: bejelentkezés szükséges' USING ERRCODE = '42501'; END IF;
  SELECT * INTO inv FROM vk_pilot_invitations WHERE token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex') FOR UPDATE;
  IF inv.id IS NULL OR inv.revoked_at IS NOT NULL OR inv.used_at IS NOT NULL OR inv.expires_at < now() THEN
    RAISE EXCEPTION 'vk_pilot: a meghívó érvénytelen, lejárt vagy már felhasznált' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO prog FROM vk_pilot_programs WHERE id = inv.program_id FOR UPDATE;
  IF NOT vk_pilot_is_active(prog.id) THEN RAISE EXCEPTION 'vk_pilot: a pilot jelenleg nem aktív' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM vk_pilot_participants WHERE program_id = prog.id AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'vk_pilot: már résztvevő vagy' USING ERRCODE = 'P0001';
  END IF;
  SELECT count(*) INTO n FROM vk_pilot_participants WHERE program_id = prog.id AND role = inv.role AND left_at IS NULL;
  IF (inv.role = 'participant' AND n >= prog.max_participants) OR (inv.role = 'employer' AND n >= prog.max_employers) THEN
    RAISE EXCEPTION 'vk_pilot: a pilot betelt' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO vk_pilot_participants (program_id, user_id, role) VALUES (prog.id, auth.uid(), inv.role);
  UPDATE vk_pilot_invitations SET used_by = auth.uid(), used_at = now() WHERE id = inv.id;
  RETURN prog.id;
END $$;

-- résztvevő: kilépés (a visszajelzései törlődnek)
CREATE OR REPLACE FUNCTION public.vk_pilot_leave(p_program uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE vk_pilot_participants SET left_at = now() WHERE program_id = p_program AND user_id = auth.uid() AND left_at IS NULL;
  DELETE FROM vk_pilot_feedback WHERE program_id = p_program AND user_id = auth.uid();
END $$;

-- visszajelzés csak aktív pilot aktív résztvevőjétől
CREATE OR REPLACE FUNCTION public.vk_pilot_feedback_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  NEW.user_id := auth.uid(); NEW.created_at := now();
  IF NEW.user_id IS NULL OR NOT vk_pilot_is_active(NEW.program_id)
     OR NOT EXISTS (SELECT 1 FROM vk_pilot_participants WHERE program_id = NEW.program_id AND user_id = NEW.user_id AND left_at IS NULL) THEN
    RAISE EXCEPTION 'vk_pilot: visszajelzés csak aktív pilot résztvevőjétől' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(*) FROM vk_pilot_feedback WHERE user_id = NEW.user_id AND created_at > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'vk_pilot: túl sok visszajelzés rövid idő alatt' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_pilot_feedback_guard ON public.vk_pilot_feedback;
CREATE TRIGGER trg_vk_pilot_feedback_guard BEFORE INSERT ON public.vk_pilot_feedback FOR EACH ROW EXECUTE FUNCTION public.vk_pilot_feedback_guard();

-- megőrzés: a pilot vége + retention_days után a visszajelzés törlődik (admin vagy ütemezett hívás)
CREATE OR REPLACE FUNCTION public.vk_pilot_purge_feedback() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF NOT (is_admin() OR current_user IN ('postgres', 'service_role')) THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  DELETE FROM vk_pilot_feedback f USING vk_pilot_programs p WHERE p.id = f.program_id AND now() > p.ends_at + make_interval(days => p.retention_days);
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $$;

-- összesített mérés és export (személyazonosító és szabad szöveg nélkül)
CREATE OR REPLACE FUNCTION public.vk_pilot_export(p_program uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_pilot: csak admin' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object(
    'program', (SELECT jsonb_build_object('code', code, 'status', status, 'starts_at', starts_at, 'ends_at', ends_at, 'max_participants', max_participants, 'max_employers', max_employers) FROM vk_pilot_programs WHERE id = p_program),
    'participants_active', (SELECT count(*) FROM vk_pilot_participants WHERE program_id = p_program AND role = 'participant' AND left_at IS NULL),
    'employers_active', (SELECT count(*) FROM vk_pilot_participants WHERE program_id = p_program AND role = 'employer' AND left_at IS NULL),
    'left', (SELECT count(*) FROM vk_pilot_participants WHERE program_id = p_program AND left_at IS NOT NULL),
    'invitations', (SELECT jsonb_build_object('total', count(*), 'used', count(used_at), 'revoked', count(revoked_at), 'expired_unused', count(*) FILTER (WHERE used_at IS NULL AND expires_at < now())) FROM vk_pilot_invitations WHERE program_id = p_program),
    'feedback_by_page', (SELECT coalesce(jsonb_object_agg(page_key, x), '{}'::jsonb) FROM (
        SELECT page_key, jsonb_build_object('n', count(*), 'rating_avg', round(avg(rating)::numeric, 2), 'rating_n', count(rating),
          'difficulty', jsonb_build_object('none', count(*) FILTER (WHERE difficulty = 'none'), 'some', count(*) FILTER (WHERE difficulty = 'some'), 'major', count(*) FILTER (WHERE difficulty = 'major')),
          'comments_n', count(comment)) AS x
        FROM vk_pilot_feedback WHERE program_id = p_program GROUP BY page_key) s),
    'note', 'összesített adat; személyazonosító és szabad szöveg nincs benne'
  ) INTO r;
  RETURN r;
END $$;

ALTER TABLE public.vk_pilot_programs     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vk_pilot_invitations  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vk_pilot_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vk_pilot_feedback     ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_pilot_programs, public.vk_pilot_invitations, public.vk_pilot_participants, public.vk_pilot_feedback FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.vk_pilot_programs TO authenticated;
GRANT SELECT, UPDATE ON public.vk_pilot_invitations TO authenticated;
GRANT SELECT ON public.vk_pilot_participants TO authenticated;
GRANT SELECT, INSERT ON public.vk_pilot_feedback TO authenticated;

DROP POLICY IF EXISTS vk_pilot_programs_admin ON public.vk_pilot_programs;
CREATE POLICY vk_pilot_programs_admin ON public.vk_pilot_programs FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin() AND status = 'draft');
DROP POLICY IF EXISTS vk_pilot_programs_member_read ON public.vk_pilot_programs;
CREATE POLICY vk_pilot_programs_member_read ON public.vk_pilot_programs FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM vk_pilot_participants pp WHERE pp.program_id = id AND pp.user_id = auth.uid()));
DROP POLICY IF EXISTS vk_pilot_inv_admin ON public.vk_pilot_invitations;
CREATE POLICY vk_pilot_inv_admin ON public.vk_pilot_invitations FOR SELECT TO authenticated USING (is_admin());
DROP POLICY IF EXISTS vk_pilot_inv_admin_revoke ON public.vk_pilot_invitations;
CREATE POLICY vk_pilot_inv_admin_revoke ON public.vk_pilot_invitations FOR UPDATE TO authenticated USING (is_admin()) WITH CHECK (is_admin());
DROP POLICY IF EXISTS vk_pilot_part_read ON public.vk_pilot_participants;
CREATE POLICY vk_pilot_part_read ON public.vk_pilot_participants FOR SELECT TO authenticated USING (user_id = auth.uid() OR is_admin());
DROP POLICY IF EXISTS vk_pilot_fb_insert ON public.vk_pilot_feedback;
CREATE POLICY vk_pilot_fb_insert ON public.vk_pilot_feedback FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS vk_pilot_fb_read_own ON public.vk_pilot_feedback;
CREATE POLICY vk_pilot_fb_read_own ON public.vk_pilot_feedback FOR SELECT TO authenticated USING (user_id = auth.uid());  -- admin csak összesítve (vk_pilot_export)

REVOKE ALL ON FUNCTION public.vk_pilot_is_active(uuid), public.vk_pilot_set_status(uuid, text), public.vk_pilot_create_invitation(uuid, text, int),
  public.vk_pilot_redeem(text), public.vk_pilot_leave(uuid), public.vk_pilot_purge_feedback(), public.vk_pilot_export(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_pilot_is_active(uuid), public.vk_pilot_set_status(uuid, text), public.vk_pilot_create_invitation(uuid, text, int),
  public.vk_pilot_redeem(text), public.vk_pilot_leave(uuid), public.vk_pilot_purge_feedback(), public.vk_pilot_export(uuid) TO authenticated;

COMMIT;

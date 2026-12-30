-- =============================================================================
-- F39 – Védett Karrier központi üzemmód-kapu (ADDITÍV, IDEMPOTENS, CSAK SZŰKÍT)
--
-- Szerveroldali pár: lib/vedett-karrier/gates/launch-gate.ts (ugyanaz a mód×képesség mátrix; tesztelve).
--
--  • vk_launch_mode_state  – egysoros üzemmód-beállítás, alapérték 'CLOSED'; kliensről nem olvasható/írható
--  • vk_launch_mode_allows(mode, capability)   – a mátrix (ismeretlen/NULL mód → CLOSED, ismeretlen képesség → false)
--  • vk_launch_mode()                          – az aktuális mód (hiányzó/érvénytelen sor → 'CLOSED')
--  • vk_launch_capability_allowed(capability)  – mátrix az aktuális módra
--  • vk_admin_set_launch_mode(p_mode, p_reason) – admin (is_admin) vagy közvetlen postgres-munkamenet
--                                                 (release-orchestrator); indoklás 10–500 karakter; auditnapló
--  • vk_launch_emergency_close(p_reason)        – EMERGENCY_RESTRICTED; admin vagy postgres; idempotens; soha nem
--                                                 bukik el rövid indoklás miatt
--  • vk_launch_mode_admin_status()              – admin olvasó összesítő (mód, régi kapcsolók, hatályos kapuk)
--
-- A meglévő kapuk viselkedése NEM lazul:
--  • vk_setting_enabled(key) = régi vk_settings-érték ÉS a mód engedi a kulcs képességét (AND). A production
--    jelenlegi állapota (minden vk_settings-kapcsoló zárt) így változatlanul zárt, bármi is a mód.
--  • vk__personalization_active (RLS USING – olvasás/törlés): régi kapcsoló ÉS own_data_access. Az own_data_access
--    a LIMITED_PILOT, PUBLIC_LAUNCH és EMERGENCY_RESTRICTED módban él: vészmódban a jogosult a saját meglévő adatait
--    továbbra is olvashatja/törölheti, de új írás (WITH CHECK → vk__personalization_ok → vk_setting_enabled) nincs.
--    Más felhasználó adatára (pl. tokenes megosztás anonként, ahol p_user ≠ auth.uid()) a seeker_personal képesség
--    kell, így vészmódban a megosztott preferencialap sem olvasható – a megosztó függvényt (vk_get_shared_preference_document,
--    amelyet más munkafolyamat is átírhat) ez a migráció NEM definiálja újra, a szűkítés a közös belső kapun át hat.
-- Nem módosul: Védett Család, Védett Útvonal, Tenyésztojás; a vk_settings sorai.
-- =============================================================================
BEGIN;

-- ─── 1. állapot ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.vk_launch_mode_state (
  id               boolean     PRIMARY KEY DEFAULT true CHECK (id),
  mode             text        NOT NULL DEFAULT 'CLOSED'
                               CHECK (mode IN ('CLOSED','PUBLIC_INFORMATION','PUBLIC_BROWSE','LIMITED_PILOT','PUBLIC_LAUNCH','EMERGENCY_RESTRICTED')),
  reason           text        CHECK (reason IS NULL OR length(reason) <= 500),
  updated_by       uuid,
  updated_by_label text        CHECK (updated_by_label IS NULL OR updated_by_label IN ('admin', 'release-orchestrator', 'migration')),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.vk_launch_mode_state (id, mode, reason, updated_by_label)
VALUES (true, 'CLOSED', 'alapérték (F39 migráció)', 'migration')
ON CONFLICT (id) DO NOTHING;   -- újrafuttatáskor a beállított módot NEM írja felül

ALTER TABLE public.vk_launch_mode_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_launch_mode_state FROM PUBLIC, anon, authenticated;   -- TRUNCATE is

-- ─── 2. mátrix (tiszta függvény; a TS CAPABILITY_MATRIX-szal azonos) ─────────
CREATE OR REPLACE FUNCTION public.vk_launch_mode_allows(p_mode text, p_capability text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE m text := CASE WHEN p_mode IN ('CLOSED','PUBLIC_INFORMATION','PUBLIC_BROWSE','LIMITED_PILOT','PUBLIC_LAUNCH','EMERGENCY_RESTRICTED')
                       THEN p_mode ELSE 'CLOSED' END;
BEGIN
  RETURN coalesce(CASE p_capability
    WHEN 'public_information'    THEN m IN ('PUBLIC_INFORMATION','PUBLIC_BROWSE','LIMITED_PILOT','PUBLIC_LAUNCH','EMERGENCY_RESTRICTED')
    WHEN 'public_browse'         THEN m IN ('PUBLIC_BROWSE','LIMITED_PILOT','PUBLIC_LAUNCH')
    WHEN 'seeker_personal'       THEN m IN ('LIMITED_PILOT','PUBLIC_LAUNCH')
    WHEN 'preference_sharing'    THEN m IN ('LIMITED_PILOT','PUBLIC_LAUNCH')
    WHEN 'own_data_access'       THEN m IN ('LIMITED_PILOT','PUBLIC_LAUNCH','EMERGENCY_RESTRICTED')
    WHEN 'employer_registration' THEN m IN ('PUBLIC_LAUNCH')
    WHEN 'employer_posting'      THEN m IN ('LIMITED_PILOT','PUBLIC_LAUNCH')
    WHEN 'expert_workspace'      THEN m IN ('CLOSED','PUBLIC_INFORMATION','PUBLIC_BROWSE','LIMITED_PILOT','PUBLIC_LAUNCH')
    WHEN 'pilot'                 THEN m IN ('LIMITED_PILOT','PUBLIC_LAUNCH')
    WHEN 'admin'                 THEN true
    ELSE false END, false);
END $$;

-- ─── 3. olvasók ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.vk_launch_mode()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT s.mode FROM vk_launch_mode_state s
                    WHERE s.id AND s.mode IN ('CLOSED','PUBLIC_INFORMATION','PUBLIC_BROWSE','LIMITED_PILOT','PUBLIC_LAUNCH','EMERGENCY_RESTRICTED')),
                  'CLOSED')
$$;

CREATE OR REPLACE FUNCTION public.vk_launch_capability_allowed(p_capability text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT vk_launch_mode_allows(vk_launch_mode(), p_capability)
$$;

-- ─── 4. meglévő kapuk: a mód CSAK szűkít (AND) ───────────────────────────────
CREATE OR REPLACE FUNCTION public.vk_setting_enabled(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT enabled FROM vk_settings WHERE key = p_key), false)
     AND vk_launch_capability_allowed(CASE p_key
           WHEN 'personal_features_enabled'     THEN 'seeker_personal'
           WHEN 'employer_registration_enabled' THEN 'employer_registration'
           WHEN 'pilot_enabled'                 THEN 'pilot'
           ELSE NULL END)
$$;

-- Olvasási (RLS USING) változat: régi kapcsoló ÉS own_data_access (vészmódban is olvasható/törölhető a saját adat).
-- Korábban: vk_setting_enabled('personal_features_enabled') = régi kapcsoló. Az új feltétel ennél SOHA nem tágabb.
CREATE OR REPLACE FUNCTION public.vk__personalization_active(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user IS NOT NULL AND vk__access_ok(p_user)
    AND coalesce((SELECT enabled FROM vk_settings WHERE key = 'personal_features_enabled'), false)
    -- a tulajdonos saját adatára own_data_access; bárki másnak (tokenes megosztás anonként, service/admin kontextus)
    -- a személyes funkciók képessége kell → vészmódban a megosztott link sem olvasható
    AND CASE WHEN p_user = auth.uid() THEN vk_launch_capability_allowed('own_data_access')
             ELSE vk_launch_capability_allowed('seeker_personal') END
    AND coalesce((SELECT personalization FROM vk_consent_state WHERE user_id = p_user), false)
    AND coalesce((SELECT event_type = 'personalization_consent_given' AND document_version = vk_current_legal_version('VK-PRIV')
          FROM vk_legal_events WHERE user_id = p_user
            AND event_type IN ('personalization_consent_given', 'personalization_consent_withdrawn')
          ORDER BY created_at DESC, id DESC LIMIT 1), false)
$$;

-- ─── 5. adminnapló: új célfajta ('launch_mode') – a meglévő listát bővíti, nem írja felül ─────────────
DO $$
DECLARE def text; vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c
   WHERE c.conrelid = 'public.vk_admin_audit_events'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%target_kind%'
   LIMIT 1;
  IF def IS NULL OR def ~ '\mlaunch_mode\M' THEN RETURN; END IF;
  -- az értékek mindkét kiírási formában ('x'::text, ... illetve '{x,y}'::text[]) kisbetűs azonosítók
  SELECT array_agg(DISTINCT m[1]) INTO vals FROM regexp_matches(def, '([a-z][a-z_]+)', 'g') AS m
   WHERE m[1] NOT IN ('target_kind', 'text');
  IF vals IS NULL OR cardinality(vals) = 0 THEN RAISE EXCEPTION 'vk_launch_mode: az adminnapló célfajta-listája nem olvasható'; END IF;
  vals := array_append(vals, 'launch_mode');
  EXECUTE (SELECT format('ALTER TABLE public.vk_admin_audit_events DROP CONSTRAINT %I', c.conname) FROM pg_constraint c
            WHERE c.conrelid = 'public.vk_admin_audit_events'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) = def LIMIT 1);
  EXECUTE format('ALTER TABLE public.vk_admin_audit_events ADD CONSTRAINT vk_admin_audit_events_target_kind_check CHECK (target_kind = ANY (%L::text[]))', vals);
END $$;

-- ─── 6. írók ─────────────────────────────────────────────────────────────────
-- Hívó: admin (is_admin) VAGY közvetlen postgres/supabase_admin munkamenet JWT nélkül (release-orchestrator).
-- PostgREST alatt a session_user 'authenticator', a role 'anon'/'authenticated'/'service_role' → ott csak az admin.
CREATE OR REPLACE FUNCTION public.vk__launch_mode_actor() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND is_admin() THEN RETURN 'admin'; END IF;
  IF auth.uid() IS NULL AND session_user IN ('postgres', 'supabase_admin')
     AND coalesce(nullif(current_setting('role', true), ''), 'none') NOT IN ('anon', 'authenticated', 'service_role') THEN
    RETURN 'release-orchestrator';
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.vk__launch_mode_write(p_mode text, p_reason text, p_actor text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE old text;
BEGIN
  INSERT INTO vk_launch_mode_state (id) VALUES (true) ON CONFLICT (id) DO NOTHING;   -- hiányzó sor → CLOSED-ból indul
  SELECT mode INTO old FROM vk_launch_mode_state WHERE id FOR UPDATE;
  IF old = p_mode THEN RETURN p_mode; END IF;   -- idempotens: nincs változás, nincs naplósor
  UPDATE vk_launch_mode_state SET mode = p_mode, reason = p_reason, updated_by = auth.uid(), updated_by_label = p_actor, updated_at = now()
   WHERE id;
  PERFORM vk_admin_audit('launch_mode.changed', 'launch_mode', 'singleton',
    jsonb_build_object('from', old, 'to', p_mode, 'reason', p_reason, 'actor_label', p_actor));
  RETURN p_mode;
END $$;

CREATE OR REPLACE FUNCTION public.vk_admin_set_launch_mode(p_mode text, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE actor text := vk__launch_mode_actor(); r text := btrim(coalesce(p_reason, ''));
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'vk_launch_mode: csak admin' USING ERRCODE = '42501'; END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('CLOSED','PUBLIC_INFORMATION','PUBLIC_BROWSE','LIMITED_PILOT','PUBLIC_LAUNCH','EMERGENCY_RESTRICTED') THEN
    RAISE EXCEPTION 'vk_launch_mode: ismeretlen üzemmód' USING ERRCODE = '22023';
  END IF;
  IF length(r) < 10 OR length(r) > 500 THEN RAISE EXCEPTION 'vk_launch_mode: indoklás 10–500 karakter' USING ERRCODE = '22023'; END IF;
  RETURN vk__launch_mode_write(p_mode, r, actor);
END $$;

CREATE OR REPLACE FUNCTION public.vk_launch_emergency_close(p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE actor text := vk__launch_mode_actor(); r text := left(btrim(coalesce(p_reason, '')), 500);
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'vk_launch_mode: csak admin' USING ERRCODE = '42501'; END IF;
  IF length(r) < 10 THEN r := 'vészzárás (indoklás nélkül): ' || coalesce(nullif(r, ''), '-'); END IF;   -- a vészzárás nem bukhat el
  RETURN vk__launch_mode_write('EMERGENCY_RESTRICTED', r, actor);
END $$;

CREATE OR REPLACE FUNCTION public.vk_launch_mode_admin_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s record; caps text[] := ARRAY['public_information','public_browse','seeker_personal','preference_sharing','own_data_access',
                                       'employer_registration','employer_posting','expert_workspace','pilot','admin'];
BEGIN
  IF vk__launch_mode_actor() IS NULL THEN RAISE EXCEPTION 'vk_launch_mode: csak admin' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM vk_launch_mode_state WHERE id;
  RETURN jsonb_build_object(
    'mode', vk_launch_mode(), 'stored_mode', s.mode, 'updated_at', s.updated_at, 'updated_by_label', s.updated_by_label, 'reason', s.reason,
    'capabilities', (SELECT jsonb_object_agg(c, vk_launch_capability_allowed(c)) FROM unnest(caps) c),
    'settings_raw', (SELECT coalesce(jsonb_object_agg(key, enabled), '{}'::jsonb) FROM vk_settings),
    'settings_effective', (SELECT jsonb_object_agg(k, vk_setting_enabled(k))
                             FROM unnest(ARRAY['personal_features_enabled','employer_registration_enabled','pilot_enabled']) k));
END $$;

-- ─── 7. jogosultságok ────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.vk_launch_mode_allows(text, text), public.vk_launch_mode(), public.vk_launch_capability_allowed(text),
  public.vk__launch_mode_actor(), public.vk__launch_mode_write(text, text, text), public.vk_admin_set_launch_mode(text, text),
  public.vk_launch_emergency_close(text), public.vk_launch_mode_admin_status() FROM PUBLIC, anon, authenticated;
-- vk_launch_mode(): szerződés szerint anon+authenticated (csak a mód neve, személyes adat nélkül – health endpoint, orchestrator)
GRANT EXECUTE ON FUNCTION public.vk_launch_mode() TO anon, authenticated, service_role;
-- a mátrix és a képesség-lekérdezés belső: a definer-kapufüggvények tulajdonosként hívják, kliensnek nem kell
GRANT EXECUTE ON FUNCTION public.vk_launch_mode_allows(text, text), public.vk_launch_capability_allowed(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.vk_admin_set_launch_mode(text, text), public.vk_launch_emergency_close(text), public.vk_launch_mode_admin_status()
  TO authenticated;   -- a függvény belül ellenőriz (admin); anon nem hívhatja
-- a vk_setting_enabled / vk__personalization_active jogai változatlanok (CREATE OR REPLACE megtartja)

COMMIT;

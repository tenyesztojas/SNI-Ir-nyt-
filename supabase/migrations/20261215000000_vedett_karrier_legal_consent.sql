-- ============================================================================
-- F5 – Védett Karrier jogi verziók, append-only eseménynapló, hozzájárulási kapu (additív)
--
-- Tervezet dokumentumok (VK-ASZF-1.0, VK-PRIV-1.0) – NEM hatályosak (status = 'draft').
-- - vk_legal_documents: verzió + sha256; csak olvasható.
-- - vk_legal_events: append-only (nincs UPDATE/DELETE kliensről; trigger tiltja), szerveroldali idő,
--   csak a hitelesített saját felhasználó írhat, kizárólag RPC-n; szabad szöveg/érzékeny tartalom nincs.
--   Fióktörléskor user_id → NULL, a minimális bizonyíték (subject_ref = a felhasználó azonosítójának
--   sha256-ja, esemény, verzió, idő) elkülönítve megmarad (megőrzés: 05 nyilvántartás).
-- - vk_consent_state: felhasználónkénti állapot; sorzárral véd a visszavonás közbeni versenyhelyzet ellen.
-- - RESTRICTIVE RLS: személyre szabott VK-táblák csak érvényes hozzájárulással olvashatók/írhatók.
-- - Visszavonás: egy tranzakcióban esemény + az összes személyre szabott VK-adat törlése.
-- - Megosztás: 7 napos szerveroldali lejárat, külön hozzájárulás, csak tokennel olvasható RPC;
--   a korábbi, token nélkül listázható publikus policy megszűnik; lejárat nélküli régi token fail-closed.
-- - Megőrzési cleanup: csak service_role, dry-run alapértelmezés.
-- ============================================================================

-- 0) Adatbázis-szintű funkciókapcsolók (alapértelmezés: ZÁRT). Csak service_role/postgres állíthatja.
--    Productionben a jogi jóváhagyás, DPIA és szakmai validáció nélkül zárva marad; a helyi tesztkörnyezet nyitja.
CREATE TABLE IF NOT EXISTS public.vk_settings (
  key        text PRIMARY KEY CHECK (key IN ('personal_features_enabled', 'employer_registration_enabled')),
  enabled    boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vk_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_settings FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.vk_setting_enabled(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT enabled FROM vk_settings WHERE key = p_key), false)
$$;
REVOKE ALL ON FUNCTION public.vk_setting_enabled(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vk_setting_enabled(text) TO anon, authenticated, service_role;

-- Új munkáltatói regisztráció közvetlen API-val sem lehetséges, amíg a kapcsoló zárt.
DROP POLICY IF EXISTS vk_employers_registration_gate ON public.vk_employers;
CREATE POLICY vk_employers_registration_gate ON public.vk_employers AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (public.vk_setting_enabled('employer_registration_enabled'));

-- 0b) Álnevesítés: HMAC-SHA256 verziózott titkos kulccsal (Supabase Vault: vault.decrypted_secrets,
--     név: vk_legal_hmac_v<N>). Ez álnevesítés, NEM anonimizálás. Hiányzó kulcsnál a jogi esemény NEM
--     rögzíthető (fail-closed, hash-alapú tartalék nincs). Új kulcsverzió csak az új eseményekre vonatkozik;
--     a meglévő bizonyítékokat nem írjuk át (a subject_ref előtagja rögzíti a verziót).
CREATE OR REPLACE FUNCTION public.vk__hmac_key(p_version int DEFAULT NULL, OUT version int, OUT key text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  SELECT substring(s.name from '^vk_legal_hmac_v([0-9]+)$')::int, s.decrypted_secret INTO version, key
    FROM vault.decrypted_secrets s
   WHERE s.name ~ '^vk_legal_hmac_v[0-9]+$'
     AND (p_version IS NULL OR substring(s.name from '^vk_legal_hmac_v([0-9]+)$')::int = p_version)
   ORDER BY substring(s.name from '^vk_legal_hmac_v([0-9]+)$')::int DESC LIMIT 1;
  IF key IS NULL OR length(key) < 32 THEN
    RAISE EXCEPTION 'vk_legal_hmac_key_missing' USING ERRCODE = '55000';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.vk__subject_ref(p_user uuid, p_version int DEFAULT NULL) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k record;
BEGIN
  SELECT * INTO k FROM vk__hmac_key(p_version);
  RETURN 'hmac-v' || k.version || ':' || encode(extensions.hmac(p_user::text, k.key, 'sha256'), 'hex');
END $$;

-- Adatvédelmi megkereséshez (service_role): egy felhasználó lehetséges álnevei minden kulcsverzióval.
CREATE OR REPLACE FUNCTION public.vk_legal_subject_refs(p_user uuid) RETURNS SETOF text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v int;
BEGIN
  FOR v IN SELECT substring(name from '^vk_legal_hmac_v([0-9]+)$')::int FROM vault.decrypted_secrets
            WHERE name ~ '^vk_legal_hmac_v[0-9]+$' LOOP
    RETURN NEXT vk__subject_ref(p_user, v);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.vk__hmac_key(int), public.vk__subject_ref(uuid, int), public.vk_legal_subject_refs(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vk_legal_subject_refs(uuid) TO service_role;

-- 1) Dokumentumverziók
CREATE TABLE IF NOT EXISTS public.vk_legal_documents (
  code        text NOT NULL,
  version     text NOT NULL,
  sha256      text NOT NULL,
  title_hu    text NOT NULL,
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  effective_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (code, version)
);
ALTER TABLE public.vk_legal_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vk_legal_documents_read ON public.vk_legal_documents;
CREATE POLICY vk_legal_documents_read ON public.vk_legal_documents FOR SELECT USING (true);
REVOKE INSERT, UPDATE, DELETE ON public.vk_legal_documents FROM PUBLIC, anon, authenticated;
INSERT INTO public.vk_legal_documents (code, version, sha256, title_hu) VALUES
  ('VK-ASZF', '1.0', '296a86cff97f972f732d4a371d5938b28145af203664ba7a53b6a6eb79e7a54b', 'Védett Karrier – ÁSZF-kiegészítés (tervezet)'),
  ('VK-PRIV', '1.0', '8b283432dc8e4833753317ba7462c1d247c25c11b25fb12ffc465871b6e8f949', 'Védett Karrier – adatkezelési tájékoztató kiegészítése (tervezet)')
ON CONFLICT (code, version) DO NOTHING;

-- Aktuális verzió: a legutóbb létrehozott nem archivált (tervezet is, helyi/teszt használatra).
CREATE OR REPLACE FUNCTION public.vk_current_legal_version(p_code text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT version FROM public.vk_legal_documents WHERE code = p_code AND status <> 'archived'
  ORDER BY created_at DESC, version DESC LIMIT 1
$$;

-- 2) Eseménynapló (append-only)
CREATE TABLE IF NOT EXISTS public.vk_legal_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  subject_ref   text NOT NULL,
  event_type    text NOT NULL CHECK (event_type IN (
                  'terms_accepted', 'privacy_acknowledged', 'age_18_confirmed',
                  'personalization_consent_given', 'personalization_consent_withdrawn',
                  'share_consent_given', 'share_revoked', 'employer_terms_accepted')),
  document_code text,
  document_version text,
  document_sha256 text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vk_legal_events_user_idx ON public.vk_legal_events (user_id, event_type, created_at DESC);
ALTER TABLE public.vk_legal_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vk_legal_events_own_read ON public.vk_legal_events;
CREATE POLICY vk_legal_events_own_read ON public.vk_legal_events FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.vk_legal_events FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.vk_legal_events_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Kivételek: fióktörlés FK-kaszkádja (csak user_id → NULL) és az ellenőrzött megőrzési törlés.
  IF TG_OP = 'UPDATE' AND NEW.user_id IS NULL AND OLD.user_id IS NOT NULL
     AND (NEW.id, NEW.subject_ref, NEW.event_type, NEW.document_code, NEW.document_version, NEW.document_sha256, NEW.created_at)
       IS NOT DISTINCT FROM (OLD.id, OLD.subject_ref, OLD.event_type, OLD.document_code, OLD.document_version, OLD.document_sha256, OLD.created_at) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND current_setting('vk.retention_cleanup', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'vk_legal_events is append-only' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS trg_vk_legal_events_append_only ON public.vk_legal_events;
CREATE TRIGGER trg_vk_legal_events_append_only BEFORE UPDATE OR DELETE ON public.vk_legal_events
  FOR EACH ROW EXECUTE FUNCTION public.vk_legal_events_append_only();

-- 3) Hozzájárulási állapot (versenyhelyzet elleni sorzár)
CREATE TABLE IF NOT EXISTS public.vk_consent_state (
  user_id         uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  personalization boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vk_consent_state ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vk_consent_state_own_read ON public.vk_consent_state;
CREATE POLICY vk_consent_state_own_read ON public.vk_consent_state FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE INSERT, UPDATE, DELETE ON public.vk_consent_state FROM PUBLIC, anon, authenticated;

-- Belépési feltételek: az aktuális ÁSZF elfogadva, az aktuális tájékoztató megismerve, 18+ nyilatkozat.
-- Kliens-szerepkör csak a SAJÁT állapotát kérdezheti le (különben más felhasználóról is választ adna).
CREATE OR REPLACE FUNCTION public.vk__access_ok(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user IS NOT NULL
    AND EXISTS (SELECT 1 FROM vk_legal_events WHERE user_id = p_user AND event_type = 'terms_accepted'
                AND document_code = 'VK-ASZF' AND document_version = vk_current_legal_version('VK-ASZF'))
    AND EXISTS (SELECT 1 FROM vk_legal_events WHERE user_id = p_user AND event_type = 'privacy_acknowledged'
                AND document_code = 'VK-PRIV' AND document_version = vk_current_legal_version('VK-PRIV'))
    AND EXISTS (SELECT 1 FROM vk_legal_events WHERE user_id = p_user AND event_type = 'age_18_confirmed')
$$;

-- Személyre szabás: belépési feltételek + érvényes kifejezett hozzájárulás az aktuális tájékoztatóhoz.
-- A sorzár (FOR SHARE) miatt egy folyamatban lévő visszavonás után az írás elutasításra kerül.
CREATE OR REPLACE FUNCTION public.vk__personalization_ok(p_user uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v boolean;
BEGIN
  IF p_user IS NULL OR NOT vk__access_ok(p_user) OR NOT vk_setting_enabled('personal_features_enabled') THEN RETURN false; END IF;
  SELECT personalization INTO v FROM vk_consent_state WHERE user_id = p_user FOR SHARE;
  IF NOT coalesce(v, false) THEN RETURN false; END IF;
  RETURN (SELECT event_type = 'personalization_consent_given' AND document_version = vk_current_legal_version('VK-PRIV')
          FROM vk_legal_events WHERE user_id = p_user
            AND event_type IN ('personalization_consent_given', 'personalization_consent_withdrawn')
          ORDER BY created_at DESC, id DESC LIMIT 1);
END $$;

-- Olvasási változat (sorzár nélkül): az olvasó (read-only) tranzakciókban is használható RLS USING-feltétel.
CREATE OR REPLACE FUNCTION public.vk__personalization_active(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user IS NOT NULL AND vk__access_ok(p_user) AND vk_setting_enabled('personal_features_enabled')
    AND coalesce((SELECT personalization FROM vk_consent_state WHERE user_id = p_user), false)
    AND coalesce((SELECT event_type = 'personalization_consent_given' AND document_version = vk_current_legal_version('VK-PRIV')
          FROM vk_legal_events WHERE user_id = p_user
            AND event_type IN ('personalization_consent_given', 'personalization_consent_withdrawn')
          ORDER BY created_at DESC, id DESC LIMIT 1), false)
$$;

-- Nyilvános burkolók: kliens-szerepkör (anon/authenticated) csak a SAJÁT állapotát kérdezheti le,
-- így a függvények nem szolgálnak orákulumként más felhasználók hozzájárulásáról (F6 biztonsági javítás).
CREATE OR REPLACE FUNCTION public.vk__caller_may_ask(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('role', true), '') NOT IN ('anon', 'authenticated') OR p_user = auth.uid()
$$;
CREATE OR REPLACE FUNCTION public.vk_karrier_access_ok(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT vk__caller_may_ask(p_user) AND vk__access_ok(p_user) $$;
CREATE OR REPLACE FUNCTION public.vk_personalization_active(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT vk__caller_may_ask(p_user) AND vk__personalization_active(p_user) $$;
CREATE OR REPLACE FUNCTION public.vk_personalization_ok(p_user uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN RETURN vk__caller_may_ask(p_user) AND vk__personalization_ok(p_user); END $$;
REVOKE ALL ON FUNCTION public.vk__access_ok(uuid), public.vk__personalization_active(uuid), public.vk__personalization_ok(uuid)
  FROM PUBLIC, anon, authenticated;

-- 4) Esemény rögzítése (csak a saját, hitelesített felhasználó; csak az aktuális verzió)
CREATE OR REPLACE FUNCTION public.vk_record_legal_event(p_event_type text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid(); doc text; ver text; sha text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  doc := CASE p_event_type
           WHEN 'terms_accepted' THEN 'VK-ASZF' WHEN 'employer_terms_accepted' THEN 'VK-ASZF'
           WHEN 'privacy_acknowledged' THEN 'VK-PRIV' WHEN 'personalization_consent_given' THEN 'VK-PRIV'
           WHEN 'age_18_confirmed' THEN NULL
           ELSE 'invalid' END;
  IF doc = 'invalid' THEN RAISE EXCEPTION 'invalid_event_type' USING ERRCODE = '22023'; END IF;
  IF p_event_type = 'personalization_consent_given' AND (NOT vk__access_ok(uid) OR NOT vk_setting_enabled('personal_features_enabled')) THEN
    RAISE EXCEPTION 'karrier_terms_required' USING ERRCODE = '42501';
  END IF;
  IF doc IS NOT NULL THEN
    ver := vk_current_legal_version(doc);
    SELECT sha256 INTO sha FROM vk_legal_documents WHERE code = doc AND version = ver;
  END IF;
  INSERT INTO vk_legal_events (user_id, subject_ref, event_type, document_code, document_version, document_sha256)
  VALUES (uid, vk__subject_ref(uid), p_event_type, doc, ver, sha);
  IF p_event_type = 'personalization_consent_given' THEN
    INSERT INTO vk_consent_state (user_id, personalization) VALUES (uid, true)
    ON CONFLICT (user_id) DO UPDATE SET personalization = true, updated_at = now();
  END IF;
END $$;

-- 5) Visszavonás: atomi; a személyre szabott VK-adatok törlése (más modul és munkáltatói adat érintetlen)
CREATE OR REPLACE FUNCTION public.vk_withdraw_personalization() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid(); n jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  -- Sorzár: a párhuzamos írások (FOR SHARE a kapuban) erre várnak, utána elutasítást kapnak.
  INSERT INTO vk_consent_state (user_id, personalization) VALUES (uid, false)
  ON CONFLICT (user_id) DO UPDATE SET personalization = false, updated_at = now();
  INSERT INTO vk_legal_events (user_id, subject_ref, event_type, document_code, document_version)
  VALUES (uid, vk__subject_ref(uid), 'personalization_consent_withdrawn', 'VK-PRIV', vk_current_legal_version('VK-PRIV'));
  WITH d1 AS (DELETE FROM work_preference_documents WHERE user_id = uid RETURNING 1),
       d2 AS (DELETE FROM vk_compatibility_results WHERE user_id = uid RETURNING 1),
       d3 AS (DELETE FROM career_interests WHERE user_id = uid RETURNING 1),
       d4 AS (DELETE FROM user_skills WHERE user_id = uid RETURNING 1),
       d5 AS (DELETE FROM career_profile_dimensions WHERE career_profile_id IN (SELECT id FROM career_profiles WHERE user_id = uid) RETURNING 1),
       d6 AS (DELETE FROM career_profiles WHERE user_id = uid RETURNING 1)
  SELECT jsonb_build_object('documents', (SELECT count(*) FROM d1), 'results', (SELECT count(*) FROM d2),
         'interests', (SELECT count(*) FROM d3), 'skills', (SELECT count(*) FROM d4),
         'dimensions', (SELECT count(*) FROM d5), 'profiles', (SELECT count(*) FROM d6)) INTO n;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.vk_record_legal_event(text), public.vk_withdraw_personalization(),
  public.vk_personalization_ok(uuid), public.vk_karrier_access_ok(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_record_legal_event(text), public.vk_withdraw_personalization(),
  public.vk_personalization_ok(uuid), public.vk_karrier_access_ok(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.vk_current_legal_version(text) TO anon, authenticated;
-- A kapufüggvényeket az anon szerepkör RLS-ellenőrzése is hívja (NULL felhasználóra false-t adnak).
GRANT EXECUTE ON FUNCTION public.vk_personalization_ok(uuid), public.vk_karrier_access_ok(uuid), public.vk_personalization_active(uuid), public.vk__caller_may_ask(uuid) TO anon, authenticated;

-- 6) Fail-closed kapu a személyre szabott táblákon (RESTRICTIVE: a meglévő tulajdonosi policyk mellé)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['career_profiles', 'career_profile_dimensions', 'user_skills', 'career_interests',
                           'vk_compatibility_results', 'work_preference_documents'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS vk_personalization_gate ON public.%I', t);
    EXECUTE format('CREATE POLICY vk_personalization_gate ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated
                    USING (public.vk_personalization_active(auth.uid())) WITH CHECK (public.vk_personalization_ok(auth.uid()))', t);
  END LOOP;
END $$;

-- 7) Megosztás: 7 napos lejárat, külön hozzájárulás, csak tokennel olvasható
ALTER TABLE public.work_preference_documents ADD COLUMN IF NOT EXISTS share_expires_at timestamptz;
DROP POLICY IF EXISTS "work_pref_doc_shared_read" ON public.work_preference_documents;   -- token nélkül listázható volt

CREATE OR REPLACE FUNCTION public.vk_share_preference_document(p_document_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid(); tok uuid := gen_random_uuid(); exp timestamptz := now() + interval '7 days';
BEGIN
  IF NOT vk_personalization_ok(uid) THEN RAISE EXCEPTION 'personalization_consent_required' USING ERRCODE = '42501'; END IF;
  UPDATE work_preference_documents SET is_shared = true, share_token = tok, share_expires_at = exp
   WHERE id = p_document_id AND user_id = uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO vk_legal_events (user_id, subject_ref, event_type, document_code, document_version)
  VALUES (uid, vk__subject_ref(uid), 'share_consent_given', 'VK-PRIV', vk_current_legal_version('VK-PRIV'));
  RETURN jsonb_build_object('share_token', tok, 'share_expires_at', exp);
END $$;

CREATE OR REPLACE FUNCTION public.vk_revoke_preference_share(p_document_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  UPDATE work_preference_documents SET is_shared = false, share_token = NULL, share_expires_at = NULL
   WHERE id = p_document_id AND user_id = uid;
  INSERT INTO vk_legal_events (user_id, subject_ref, event_type)
  VALUES (uid, vk__subject_ref(uid), 'share_revoked');
END $$;

-- Tokennel olvasás: csak érvényes (nem lejárt) token, a tulajdonos élő hozzájárulása mellett, és csak a
-- megjelenítéshez szükséges oszlopok (a tulajdonos azonosítója és a token nem kerül ki – F6 javítás).
DROP FUNCTION IF EXISTS public.vk_get_shared_preference_document(uuid);
CREATE FUNCTION public.vk_get_shared_preference_document(p_token uuid)
RETURNS TABLE (title_hu text, generated_text_hu text, selected_dimension_codes jsonb, updated_at timestamptz, share_expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.title_hu, d.generated_text_hu, d.selected_dimension_codes, d.updated_at, d.share_expires_at
    FROM work_preference_documents d
   WHERE p_token IS NOT NULL AND d.share_token = p_token AND d.is_shared
     AND d.share_expires_at IS NOT NULL AND d.share_expires_at > now()
     AND vk__personalization_active(d.user_id)
$$;
REVOKE ALL ON FUNCTION public.vk_share_preference_document(uuid), public.vk_revoke_preference_share(uuid),
  public.vk_get_shared_preference_document(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vk_share_preference_document(uuid), public.vk_revoke_preference_share(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.vk_get_shared_preference_document(uuid) TO anon, authenticated;

-- 8a) A munkáltatói auditnapló guardja: változatlan append-only, kivéve az ellenőrzött megőrzési törlést
--     (a GUC-ot csak a vk_retention_cleanup állítja; DELETE-jog a kliens-szerepköröknek nincs).
CREATE OR REPLACE FUNCTION public.vk_employer_status_events_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.employer_id IS NULL AND OLD.employer_id IS NOT NULL
     AND (NEW.id, NEW.actor_user_id, NEW.actor_kind, NEW.from_status, NEW.to_status, NEW.reason, NEW.created_at)
         IS NOT DISTINCT FROM (OLD.id, OLD.actor_user_id, OLD.actor_kind, OLD.from_status, OLD.to_status, OLD.reason, OLD.created_at) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND current_setting('vk.retention_cleanup', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'vk_employer_status_events is append-only' USING ERRCODE = '42501';
END $$;
REVOKE DELETE, UPDATE, TRUNCATE ON public.vk_employer_status_events FROM PUBLIC, anon, authenticated;

-- 8) Megőrzési cleanup (05: eredmény 90 nap, lejárt lehetőség 90 nap, munkáltatói audit 12 hónap).
--    Csak service_role; alapból dry-run. Az audit-trigger csak ezen a szűk úton enged törlést.
CREATE OR REPLACE FUNCTION public.vk_retention_cleanup(p_dry_run boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  r := jsonb_build_object(
    'compatibility_results_90d', (SELECT count(*) FROM vk_compatibility_results WHERE updated_at < now() - interval '90 days'),
    'expired_opportunities_90d', (SELECT count(*) FROM vk_opportunities WHERE valid_until IS NOT NULL AND valid_until < (now() - interval '90 days')::date),
    'employer_audit_12m', (SELECT count(*) FROM vk_employer_status_events WHERE created_at < now() - interval '12 months'),
    'dry_run', p_dry_run);
  IF NOT p_dry_run THEN
    PERFORM set_config('vk.retention_cleanup', 'on', true);
    DELETE FROM vk_compatibility_results WHERE updated_at < now() - interval '90 days';
    DELETE FROM vk_opportunities WHERE valid_until IS NOT NULL AND valid_until < (now() - interval '90 days')::date;
    DELETE FROM vk_employer_status_events WHERE created_at < now() - interval '12 months';
    PERFORM set_config('vk.retention_cleanup', 'off', true);
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.vk_retention_cleanup(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vk_retention_cleanup(boolean) TO service_role;

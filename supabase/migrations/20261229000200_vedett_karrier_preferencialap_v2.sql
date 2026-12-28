-- ============================================================
-- F19 – Preferencialap 2.0 (Védett Karrier) – CSAK ADDITÍV, idempotens
--
-- 1) Új oszlopok: share_items (kiválasztott témák), own_texts (saját szöveg témánként), template_version.
-- 2) Megosztási mezők védelme: is_shared / share_token / share_expires_at kliensről KÖZVETLENÜL nem írható,
--    csak a naplózott, hozzájárulást ellenőrző RPC-ken át (vk_share_preference_document / vk_revoke_preference_share).
--    Korábban a tulajdonos a saját során (work_pref_doc_user_own) tetszőleges tokent és lejáratot is beállíthatott
--    volna a 7 napos szabály és a hozzájárulási napló megkerülésével – ezt zárja le.
-- 3) Tartalomváltozás megosztott lapon → a link automatikusan megszűnik (a hozzájárulás a korábbi előnézetre szólt),
--    naplózott 'share_revoked' eseménnyel.
-- 4) A lap csak a tulajdonos saját karrierprofiljához köthető.
-- A meglévő biztonság nem gyengül: RLS, a személyre szabási kapu, a tokenes olvasás és a 7 napos lejárat változatlan.
-- ============================================================

ALTER TABLE public.work_preference_documents ADD COLUMN IF NOT EXISTS share_items jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.work_preference_documents ADD COLUMN IF NOT EXISTS own_texts jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.work_preference_documents ADD COLUMN IF NOT EXISTS template_version smallint NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_pref_docs_v2_shape') THEN
    ALTER TABLE public.work_preference_documents ADD CONSTRAINT work_pref_docs_v2_shape CHECK (
      jsonb_typeof(share_items) = 'array' AND jsonb_array_length(share_items) <= 10
      AND jsonb_typeof(own_texts) = 'object' AND length(own_texts::text) <= 12000
      AND template_version BETWEEN 1 AND 2
      AND length(title_hu) <= 200 AND length(generated_text_hu) <= 40000
    ) NOT VALID;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.vk_pref_doc_share_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  -- kliensszerepkör (PostgREST: anon / authenticated); a service_role és a migrációs szerepkör nem korlátozott
  client boolean := coalesce(current_setting('role', true), 'none') IN ('anon', 'authenticated');
  via_rpc boolean := coalesce(current_setting('vk.pref_share_rpc', true), '') = 'on';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM career_profiles p WHERE p.id = NEW.career_profile_id AND p.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'career_profile_owner_mismatch' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF client AND NOT via_rpc AND (NEW.is_shared OR NEW.share_token IS NOT NULL OR NEW.share_expires_at IS NOT NULL) THEN
      RAISE EXCEPTION 'share_fields_rpc_only' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF client AND NOT via_rpc AND (NEW.is_shared IS DISTINCT FROM OLD.is_shared
      OR NEW.share_token IS DISTINCT FROM OLD.share_token OR NEW.share_expires_at IS DISTINCT FROM OLD.share_expires_at) THEN
    RAISE EXCEPTION 'share_fields_rpc_only' USING ERRCODE = '42501';
  END IF;
  IF NOT via_rpc AND OLD.is_shared
     AND (NEW.title_hu, NEW.generated_text_hu, NEW.selected_dimension_codes, NEW.share_items, NEW.own_texts)
         IS DISTINCT FROM (OLD.title_hu, OLD.generated_text_hu, OLD.selected_dimension_codes, OLD.share_items, OLD.own_texts) THEN
    NEW.is_shared := false; NEW.share_token := NULL; NEW.share_expires_at := NULL;
    INSERT INTO vk_legal_events (user_id, subject_ref, event_type) VALUES (NEW.user_id, vk__subject_ref(NEW.user_id), 'share_revoked');
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.vk_pref_doc_share_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vk_pref_doc_share_guard ON public.work_preference_documents;
CREATE TRIGGER trg_vk_pref_doc_share_guard
  BEFORE INSERT OR UPDATE ON public.work_preference_documents
  FOR EACH ROW EXECUTE FUNCTION public.vk_pref_doc_share_guard();

-- A megosztási RPC-k változatlan szabályokkal (hozzájárulás, új token, 7 nap, napló), csak a guard-jelzéssel bővítve.
-- Új link kérése a régi tokent azonnal érvényteleníti (tokenrotáció).
CREATE OR REPLACE FUNCTION public.vk_share_preference_document(p_document_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid(); tok uuid := gen_random_uuid(); exp timestamptz := now() + interval '7 days';
BEGIN
  IF NOT vk_personalization_ok(uid) THEN RAISE EXCEPTION 'personalization_consent_required' USING ERRCODE = '42501'; END IF;
  PERFORM set_config('vk.pref_share_rpc', 'on', true);
  UPDATE work_preference_documents SET is_shared = true, share_token = tok, share_expires_at = exp
   WHERE id = p_document_id AND user_id = uid AND length(generated_text_hu) > 0;
  IF NOT FOUND THEN PERFORM set_config('vk.pref_share_rpc', 'off', true); RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM set_config('vk.pref_share_rpc', 'off', true);
  INSERT INTO vk_legal_events (user_id, subject_ref, event_type, document_code, document_version)
  VALUES (uid, vk__subject_ref(uid), 'share_consent_given', 'VK-PRIV', vk_current_legal_version('VK-PRIV'));
  RETURN jsonb_build_object('share_token', tok, 'share_expires_at', exp);
END $$;

CREATE OR REPLACE FUNCTION public.vk_revoke_preference_share(p_document_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  PERFORM set_config('vk.pref_share_rpc', 'on', true);
  UPDATE work_preference_documents SET is_shared = false, share_token = NULL, share_expires_at = NULL
   WHERE id = p_document_id AND user_id = uid;
  PERFORM set_config('vk.pref_share_rpc', 'off', true);
  INSERT INTO vk_legal_events (user_id, subject_ref, event_type)
  VALUES (uid, vk__subject_ref(uid), 'share_revoked');
END $$;

REVOKE ALL ON FUNCTION public.vk_share_preference_document(uuid), public.vk_revoke_preference_share(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_share_preference_document(uuid), public.vk_revoke_preference_share(uuid) TO authenticated;

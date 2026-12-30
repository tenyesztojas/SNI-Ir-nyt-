-- =============================================================================
-- Védett Karrier – W3/F34: a preferencialap megosztási tokenje CSAK lenyomatként (SHA-256) tárolódik.
--
-- ADDITÍV, IDEMPOTENS. Függés: 20261215000000_vedett_karrier_legal_consent (vk_get_shared_preference_document,
-- vk__personalization_active, vk_legal_events), 20261229000200_vedett_karrier_preferencialap_v2 (guard, RPC-k).
--
-- 1) Új tábla: vk_pref_share_links – linkenként a token lenyomata, lejárat (kötelező, legfeljebb 7 nap), visszavonás oka.
--    Kliensszerepkör semmilyen jogot nem kap rá; csak a SECURITY DEFINER RPC-k érik el.
-- 2) work_preference_documents.share_token ezentúl mindig NULL (CHECK) – a nyers token sehol nincs tárolva.
--    A meglévő, élő linkek lenyomata átkerül (a már kiküldött linkek tovább működnek a lejáratukig).
-- 3) vk_share_preference_document(p_document_id, p_days DEFAULT 7): lejárat 1–7 nap (alapértelmezés 7, maximum 7).
--    A token továbbra is UUID-formátumú (122 bit véletlen) – a 0a57e17 production kód útvonal-ellenőrzésével kompatibilis.
-- 4) vk_get_shared_preference_document(uuid): változatlan aláírás és kimenet, de lenyomat alapján keres.
-- 5) vk_shared_preference_status(uuid): 'active' | 'gone' (létezett, de lejárt/visszavont) | 'unknown' – a 410-es válaszhoz.
--    Tartalmat, tulajdonost, dátumot NEM ad vissza.
-- 6) A tartalom módosítása (guard) és a visszavonás a link-sort is visszavonja; 90 napnál régebbi inaktív link-sor törlődik.
-- =============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS public.vk_pref_share_links (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id   uuid        NOT NULL REFERENCES public.work_preference_documents(id) ON DELETE CASCADE,
  user_id       uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash    text        NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  revoke_reason text        CHECK (revoke_reason IS NULL OR revoke_reason IN ('owner', 'rotated', 'content_changed')),
  CONSTRAINT vk_pref_share_links_expiry CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days'),
  CONSTRAINT vk_pref_share_links_revoked CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS vk_pref_share_links_doc_active_idx ON public.vk_pref_share_links (document_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS vk_pref_share_links_user_idx ON public.vk_pref_share_links (user_id, created_at DESC);

ALTER TABLE public.vk_pref_share_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_pref_share_links FROM PUBLIC, anon, authenticated;

-- belső: token → lenyomat (kliens nem hívhatja)
CREATE OR REPLACE FUNCTION public.vk__pref_share_hash(p_token text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT encode(extensions.digest(lower(btrim(coalesce(p_token, ''))), 'sha256'), 'hex')
$$;
REVOKE ALL ON FUNCTION public.vk__pref_share_hash(text) FROM PUBLIC, anon, authenticated;

-- meglévő élő linkek átvétele lenyomatként (lejárat legfeljebb 7 nap mostantól), majd a nyers token törlése
INSERT INTO public.vk_pref_share_links (document_id, user_id, token_hash, created_at, expires_at)
SELECT d.id, d.user_id, public.vk__pref_share_hash(d.share_token::text),
       least(d.share_expires_at, now() + interval '7 days') - interval '7 days',
       least(d.share_expires_at, now() + interval '7 days')
  FROM public.work_preference_documents d
 WHERE d.share_token IS NOT NULL AND d.is_shared AND d.share_expires_at IS NOT NULL AND d.share_expires_at > now()
ON CONFLICT (token_hash) DO NOTHING;

UPDATE public.work_preference_documents
   SET share_token = NULL,
       share_expires_at = CASE WHEN share_expires_at IS NULL THEN NULL ELSE least(share_expires_at, now() + interval '7 days') END
 WHERE share_token IS NOT NULL;

ALTER TABLE public.work_preference_documents DROP CONSTRAINT IF EXISTS work_pref_docs_share_token_hash_only;
ALTER TABLE public.work_preference_documents ADD CONSTRAINT work_pref_docs_share_token_hash_only CHECK (share_token IS NULL);

-- guard: változatlan szabályok + a tartalom módosítása a link-sort is visszavonja
CREATE OR REPLACE FUNCTION public.vk_pref_doc_share_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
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
    UPDATE vk_pref_share_links SET revoked_at = now(), revoke_reason = 'content_changed' WHERE document_id = NEW.id AND revoked_at IS NULL;
    INSERT INTO vk_legal_events (user_id, subject_ref, event_type) VALUES (NEW.user_id, vk__subject_ref(NEW.user_id), 'share_revoked');
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.vk_pref_doc_share_guard() FROM PUBLIC, anon, authenticated;

-- megosztás: lejárat 1–7 nap (alapértelmezés 7); a régi link azonnal megszűnik (tokenrotáció)
DROP FUNCTION IF EXISTS public.vk_share_preference_document(uuid);
CREATE OR REPLACE FUNCTION public.vk_share_preference_document(p_document_id uuid, p_days integer DEFAULT 7) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid(); tok uuid := gen_random_uuid(); d integer := coalesce(p_days, 7); exp timestamptz;
BEGIN
  IF NOT vk_personalization_ok(uid) THEN RAISE EXCEPTION 'personalization_consent_required' USING ERRCODE = '42501'; END IF;
  IF d < 1 OR d > 7 THEN RAISE EXCEPTION 'invalid_share_expiry' USING ERRCODE = '22023'; END IF;
  exp := now() + make_interval(days => d);
  PERFORM 1 FROM work_preference_documents WHERE id = p_document_id AND user_id = uid AND length(generated_text_hu) > 0 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM vk_pref_share_links WHERE user_id = uid AND coalesce(revoked_at, expires_at) < now() - interval '90 days';
  UPDATE vk_pref_share_links SET revoked_at = now(), revoke_reason = 'rotated' WHERE document_id = p_document_id AND revoked_at IS NULL;
  INSERT INTO vk_pref_share_links (document_id, user_id, token_hash, expires_at) VALUES (p_document_id, uid, vk__pref_share_hash(tok::text), exp);
  PERFORM set_config('vk.pref_share_rpc', 'on', true);
  UPDATE work_preference_documents SET is_shared = true, share_token = NULL, share_expires_at = exp WHERE id = p_document_id AND user_id = uid;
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
  UPDATE vk_pref_share_links SET revoked_at = now(), revoke_reason = 'owner' WHERE document_id = p_document_id AND user_id = uid AND revoked_at IS NULL;
  PERFORM set_config('vk.pref_share_rpc', 'on', true);
  UPDATE work_preference_documents SET is_shared = false, share_token = NULL, share_expires_at = NULL
   WHERE id = p_document_id AND user_id = uid;
  PERFORM set_config('vk.pref_share_rpc', 'off', true);
  INSERT INTO vk_legal_events (user_id, subject_ref, event_type)
  VALUES (uid, vk__subject_ref(uid), 'share_revoked');
END $$;

REVOKE ALL ON FUNCTION public.vk_share_preference_document(uuid, integer), public.vk_revoke_preference_share(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_share_preference_document(uuid, integer), public.vk_revoke_preference_share(uuid) TO authenticated;

-- megosztott tartalom: lenyomat alapján, élő link + élő megosztás + élő hozzájárulás mellett (aláírás és kimenet változatlan)
CREATE OR REPLACE FUNCTION public.vk_get_shared_preference_document(p_token uuid)
RETURNS TABLE (title_hu text, generated_text_hu text, selected_dimension_codes jsonb, updated_at timestamptz, share_expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.title_hu, d.generated_text_hu, d.selected_dimension_codes, d.updated_at, least(l.expires_at, d.share_expires_at)
    FROM vk_pref_share_links l
    JOIN work_preference_documents d ON d.id = l.document_id AND d.user_id = l.user_id
   WHERE p_token IS NOT NULL AND l.token_hash = vk__pref_share_hash(p_token::text)
     AND l.revoked_at IS NULL AND l.expires_at > now()
     AND d.is_shared AND d.share_expires_at IS NOT NULL AND d.share_expires_at > now()
     AND vk__personalization_active(d.user_id)
$$;
REVOKE ALL ON FUNCTION public.vk_get_shared_preference_document(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vk_get_shared_preference_document(uuid) TO anon, authenticated;

-- link állapota a 404/410 megkülönböztetéséhez: csak az kap 'gone'-t, aki a (valaha érvényes) tokent birtokolja
CREATE OR REPLACE FUNCTION public.vk_shared_preference_status(p_token uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p_token IS NULL THEN 'unknown'
    WHEN EXISTS (SELECT 1 FROM vk_get_shared_preference_document(p_token)) THEN 'active'
    WHEN EXISTS (SELECT 1 FROM vk_pref_share_links l WHERE l.token_hash = vk__pref_share_hash(p_token::text)) THEN 'gone'
    ELSE 'unknown' END
$$;
REVOKE ALL ON FUNCTION public.vk_shared_preference_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vk_shared_preference_status(uuid) TO anon, authenticated;

COMMIT;

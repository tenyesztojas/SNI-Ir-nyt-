-- =============================================================================
-- Védett Karrier – F12: jóváhagyott munkáltató szervezeti profiljának szerkesztése
-- ADDITÍV, IDEMPOTENS. Meglévő táblát, oszlopot, policyt NEM gyengít; a vk_employers státusz-guard
-- (vk_employers_guard) és az „owner_update_pending” RLS-policy változatlan.
--
-- Döntés (docs/vedett-karrier/f16-f24/W2-F12-F9.md):
--   • A jóváhagyott munkáltató a szervezeti adatait CSAK a vk_employer_update_profile() függvénnyel
--     módosíthatja (közvetlen PostgREST-UPDATE jóváhagyott állapotban továbbra is 0 sort érint – RLS).
--   • A kapcsolattartó e-mail-cím (nem nyilvános, a kapcsolattartás csatornája) azonnal módosul, naplózva.
--   • A szervezet neve és a weboldal az adminisztrátori jóváhagyás alapja (azonosítás) → jelentős módosítás:
--     NEM lép életbe azonnal, hanem ellenőrzési kérelem lesz (vk_employer_profile_requests), amelyet
--     adminisztrátor hagy jóvá vagy indokolással utasít el (vk_admin_review_employer_profile_request).
--     Addig a korábbi, jóváhagyott adatok maradnak érvényben; a munkáltató a kérelmet visszavonhatja.
--     A munkáltató státusza közben jóváhagyott marad (a nyilvános munkakörök nem tűnnek el).
--   • Felfüggesztett, függő vagy elutasított munkáltató ezzel a függvénnyel nem szerkeszthet
--     (függő: a meglévő pending-szerkesztés; elutasított: vk_employer_resubmit).
--   • Minden módosítás és döntés append-only naplóba kerül (vk_employer_profile_events).
--   • Fióktörlés: a kérelmek és a napló a munkáltatói fiókkal együtt törlődnek (ON DELETE CASCADE a
--     vk_employers-en át, amely az auth.users törlésével kaszkádol); a szereplő azonosítója más fiók
--     (admin) törlésekor NULL lesz. Az append-only guard csak ezt a két FK-kaszkádot engedi.
--   • Visszaélés elleni korlát: 24 órán belül legfeljebb 5 ellenőrzési kérelem munkáltatónként.
-- =============================================================================

BEGIN;

-- ─── 1) ellenőrzési kérelmek ───
CREATE TABLE IF NOT EXISTS public.vk_employer_profile_requests (
  id                          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id                 uuid        NOT NULL REFERENCES public.vk_employers(id) ON DELETE CASCADE,
  requested_by                uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  previous_organization_name  text        NOT NULL,
  previous_website_url        text,
  proposed_organization_name  text        NOT NULL
                              CHECK (char_length(btrim(proposed_organization_name)) BETWEEN 2 AND 200),
  proposed_website_url        text
                              CHECK (proposed_website_url IS NULL
                                     OR (char_length(proposed_website_url) <= 300 AND proposed_website_url ~* '^https://[^\s]+$')),
  status                      text        NOT NULL DEFAULT 'pending'
                              CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  decided_by                  uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  decision_reason             text        CHECK (decision_reason IS NULL OR char_length(decision_reason) <= 1000),
  decided_at                  timestamptz,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_vk_employer_profile_requests_one_pending
  ON public.vk_employer_profile_requests (employer_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_vk_employer_profile_requests_status
  ON public.vk_employer_profile_requests (status, created_at);

-- ─── 2) append-only napló ───
CREATE TABLE IF NOT EXISTS public.vk_employer_profile_events (
  id              bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employer_id     uuid        NOT NULL REFERENCES public.vk_employers(id) ON DELETE CASCADE,
  request_id      uuid,
  actor_user_id   uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_kind      text        NOT NULL CHECK (actor_kind IN ('owner', 'admin')),
  event           text        NOT NULL CHECK (event IN ('contact_updated', 'review_requested', 'review_withdrawn',
                                                         'review_approved', 'review_rejected')),
  changed_fields  text[]      NOT NULL DEFAULT '{}'
                              CHECK (changed_fields <@ ARRAY['organization_name', 'contact_email', 'website_url']::text[]),
  old_values      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  new_values      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  reason          text        CHECK (reason IS NULL OR char_length(reason) <= 1000),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vk_employer_profile_events_employer
  ON public.vk_employer_profile_events (employer_id, created_at DESC);

-- ─── 3) védő triggerek ───
-- Kérelem: csak a dedikált függvények (tranzakció-lokális jelző) módosíthatják; kivétel: FK-kaszkád (SET NULL / CASCADE).
CREATE OR REPLACE FUNCTION public.vk_employer_profile_requests_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('vk.employer_profile_rpc', true), '') = 'on' THEN
    IF TG_OP = 'INSERT' THEN NEW.created_at := now(); END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.vk_employers e WHERE e.id = OLD.employer_id) THEN
    RETURN OLD;                                                      -- munkáltatói fiók törlése (kaszkád)
  END IF;
  IF TG_OP = 'UPDATE'
     AND (NEW.id, NEW.employer_id, NEW.previous_organization_name, NEW.previous_website_url, NEW.proposed_organization_name,
          NEW.proposed_website_url, NEW.status, NEW.decision_reason, NEW.decided_at, NEW.created_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.employer_id, OLD.previous_organization_name, OLD.previous_website_url, OLD.proposed_organization_name,
          OLD.proposed_website_url, OLD.status, OLD.decision_reason, OLD.decided_at, OLD.created_at)
     AND ((NEW.requested_by IS NULL AND OLD.requested_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.requested_by))
          OR NEW.requested_by IS NOT DISTINCT FROM OLD.requested_by)
     AND ((NEW.decided_by IS NULL AND OLD.decided_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.decided_by))
          OR NEW.decided_by IS NOT DISTINCT FROM OLD.decided_by) THEN
    RETURN NEW;                                                      -- szereplő fiókjának törlése (SET NULL)
  END IF;
  RAISE EXCEPTION 'vk_employer_profile_requests: only via vk_employer_update_profile() / vk_admin_review_employer_profile_request()'
    USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION public.vk_employer_profile_requests_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vk_employer_profile_requests_guard ON public.vk_employer_profile_requests;
CREATE TRIGGER trg_vk_employer_profile_requests_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.vk_employer_profile_requests
  FOR EACH ROW EXECUTE FUNCTION public.vk_employer_profile_requests_guard();

CREATE OR REPLACE FUNCTION public.vk_employer_profile_events_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF coalesce(current_setting('vk.employer_profile_rpc', true), '') <> 'on' THEN
      RAISE EXCEPTION 'vk_employer_profile_events: written only by the profile functions' USING ERRCODE = '42501';
    END IF;
    NEW.created_at := now();
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.vk_employers e WHERE e.id = OLD.employer_id) THEN
    RETURN OLD;                                                      -- munkáltatói fiók törlése (kaszkád)
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.actor_user_id IS NULL AND OLD.actor_user_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.actor_user_id)
     AND (NEW.id, NEW.employer_id, NEW.request_id, NEW.actor_kind, NEW.event, NEW.changed_fields, NEW.old_values, NEW.new_values,
          NEW.reason, NEW.created_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.employer_id, OLD.request_id, OLD.actor_kind, OLD.event, OLD.changed_fields, OLD.old_values, OLD.new_values,
          OLD.reason, OLD.created_at) THEN
    RETURN NEW;                                                      -- szereplő fiókjának törlése (SET NULL)
  END IF;
  RAISE EXCEPTION 'vk_employer_profile_events is append-only' USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION public.vk_employer_profile_events_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vk_employer_profile_events_guard ON public.vk_employer_profile_events;
CREATE TRIGGER trg_vk_employer_profile_events_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.vk_employer_profile_events
  FOR EACH ROW EXECUTE FUNCTION public.vk_employer_profile_events_guard();

-- ─── 4) jogosultságok és RLS: kliensről csak olvasás (saját munkáltató vagy admin) ───
ALTER TABLE public.vk_employer_profile_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vk_employer_profile_events   ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.vk_employer_profile_requests FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.vk_employer_profile_events   FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vk_employer_profile_requests TO authenticated;
GRANT SELECT ON public.vk_employer_profile_events   TO authenticated;
GRANT ALL ON public.vk_employer_profile_requests TO service_role;
GRANT SELECT, INSERT ON public.vk_employer_profile_events TO service_role;

DROP POLICY IF EXISTS "vk_employer_profile_requests: owner_select" ON public.vk_employer_profile_requests;
CREATE POLICY "vk_employer_profile_requests: owner_select"
  ON public.vk_employer_profile_requests FOR SELECT TO authenticated
  USING (employer_id IN (SELECT e.id FROM public.vk_employers e WHERE e.owner_user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS "vk_employer_profile_requests: admin_select" ON public.vk_employer_profile_requests;
CREATE POLICY "vk_employer_profile_requests: admin_select"
  ON public.vk_employer_profile_requests FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.role = 'admin'));

DROP POLICY IF EXISTS "vk_employer_profile_events: owner_select" ON public.vk_employer_profile_events;
CREATE POLICY "vk_employer_profile_events: owner_select"
  ON public.vk_employer_profile_events FOR SELECT TO authenticated
  USING (employer_id IN (SELECT e.id FROM public.vk_employers e WHERE e.owner_user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS "vk_employer_profile_events: admin_select" ON public.vk_employer_profile_events;
CREATE POLICY "vk_employer_profile_events: admin_select"
  ON public.vk_employer_profile_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.role = 'admin'));

-- ─── 5) segédfüggvény: normalizálás és ellenőrzés (ugyanaz a szabály, mint a regisztrációnál) ───
CREATE OR REPLACE FUNCTION public.vk__employer_profile_normalize(
  p_organization_name text, p_contact_email text, p_website_url text,
  OUT organization_name text, OUT contact_email text, OUT website_url text)
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
BEGIN
  organization_name := btrim(coalesce(p_organization_name, ''));
  contact_email     := lower(btrim(coalesce(p_contact_email, '')));
  website_url       := nullif(btrim(coalesce(p_website_url, '')), '');
  IF char_length(organization_name) NOT BETWEEN 2 AND 200 OR organization_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_organization_name' USING ERRCODE = '22023';
  END IF;
  IF char_length(contact_email) > 254 OR contact_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR contact_email ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_contact_email' USING ERRCODE = '22023';
  END IF;
  IF website_url IS NOT NULL AND (char_length(website_url) > 300 OR website_url !~* '^https://[^\s]+$' OR website_url ~ '[[:cntrl:]]') THEN
    RAISE EXCEPTION 'invalid_website_url' USING ERRCODE = '22023';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.vk__employer_profile_normalize(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk__employer_profile_normalize(text, text, text) TO authenticated, service_role;

-- ─── 6) tulajdonosi szerkesztés (csak jóváhagyott munkáltató) ───
CREATE OR REPLACE FUNCTION public.vk_employer_update_profile(
  p_organization_name text,
  p_contact_email     text,
  p_website_url       text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor   uuid := auth.uid();
  v_emp     public.vk_employers;
  v_n       record;
  v_pending public.vk_employer_profile_requests;
  v_req_id  uuid;
  v_fields  text[] := '{}';
  v_contact boolean;
  v_review  boolean;
  v_recent  int;
  v_result  jsonb := jsonb_build_object('contact_updated', false, 'review_requested', false, 'review_withdrawn', false);
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_emp FROM public.vk_employers WHERE owner_user_id = v_actor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'employer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_emp.status = 'suspended' THEN
    RAISE EXCEPTION 'employer_suspended' USING ERRCODE = '42501';
  END IF;
  IF v_emp.status <> 'approved' THEN
    RAISE EXCEPTION 'profile_edit_requires_approved' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_n FROM public.vk__employer_profile_normalize(p_organization_name, p_contact_email, p_website_url);
  SELECT * INTO v_pending FROM public.vk_employer_profile_requests
   WHERE employer_id = v_emp.id AND status = 'pending' FOR UPDATE;

  v_contact := v_n.contact_email IS DISTINCT FROM v_emp.contact_email;
  v_review  := (v_n.organization_name IS DISTINCT FROM v_emp.organization_name)
            OR (v_n.website_url IS DISTINCT FROM v_emp.website_url);

  -- változatlan ellenőrzési kérelem: nincs új kérelem
  IF v_review AND v_pending.id IS NOT NULL
     AND v_pending.proposed_organization_name IS NOT DISTINCT FROM v_n.organization_name
     AND v_pending.proposed_website_url IS NOT DISTINCT FROM v_n.website_url THEN
    v_review := false;
    v_pending := NULL;           -- érvényben marad, nem vonjuk vissza
  ELSIF NOT v_review AND v_pending.id IS NULL THEN
    v_pending := NULL;
  END IF;

  IF NOT v_contact AND NOT v_review AND v_pending.id IS NULL THEN
    RAISE EXCEPTION 'no_changes' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('vk.employer_profile_rpc', 'on', true);

  IF v_contact THEN
    UPDATE public.vk_employers SET contact_email = v_n.contact_email WHERE id = v_emp.id;
    INSERT INTO public.vk_employer_profile_events (employer_id, actor_user_id, actor_kind, event, changed_fields, old_values, new_values)
    VALUES (v_emp.id, v_actor, 'owner', 'contact_updated', ARRAY['contact_email'],
            jsonb_build_object('contact_email', v_emp.contact_email), jsonb_build_object('contact_email', v_n.contact_email));
    v_result := v_result || jsonb_build_object('contact_updated', true);
  END IF;

  -- a korábbi függő kérelem visszavonása (új javaslat váltja, vagy a javaslat visszaállt a jelenlegi adatokra)
  IF v_pending.id IS NOT NULL THEN
    UPDATE public.vk_employer_profile_requests
       SET status = 'withdrawn', decided_at = now(), decision_reason = CASE WHEN v_review THEN 'superseded' ELSE 'reverted' END
     WHERE id = v_pending.id;
    INSERT INTO public.vk_employer_profile_events (employer_id, request_id, actor_user_id, actor_kind, event, reason)
    VALUES (v_emp.id, v_pending.id, v_actor, 'owner', 'review_withdrawn', CASE WHEN v_review THEN 'superseded' ELSE 'reverted' END);
    v_result := v_result || jsonb_build_object('review_withdrawn', true);
  END IF;

  IF v_review THEN
    SELECT count(*) INTO v_recent FROM public.vk_employer_profile_events
     WHERE employer_id = v_emp.id AND event = 'review_requested' AND created_at > now() - interval '24 hours';
    IF v_recent >= 5 THEN
      RAISE EXCEPTION 'too_many_profile_requests' USING ERRCODE = '54000';
    END IF;
    IF v_n.organization_name IS DISTINCT FROM v_emp.organization_name THEN v_fields := array_append(v_fields, 'organization_name'::text); END IF;
    IF v_n.website_url IS DISTINCT FROM v_emp.website_url THEN v_fields := array_append(v_fields, 'website_url'::text); END IF;
    INSERT INTO public.vk_employer_profile_requests
      (employer_id, requested_by, previous_organization_name, previous_website_url, proposed_organization_name, proposed_website_url)
    VALUES (v_emp.id, v_actor, v_emp.organization_name, v_emp.website_url, v_n.organization_name, v_n.website_url)
    RETURNING id INTO v_req_id;
    INSERT INTO public.vk_employer_profile_events (employer_id, request_id, actor_user_id, actor_kind, event, changed_fields, old_values, new_values)
    VALUES (v_emp.id, v_req_id, v_actor, 'owner', 'review_requested', v_fields,
            jsonb_build_object('organization_name', v_emp.organization_name, 'website_url', v_emp.website_url),
            jsonb_build_object('organization_name', v_n.organization_name, 'website_url', v_n.website_url));
    v_result := v_result || jsonb_build_object('review_requested', true, 'request_id', v_req_id);
  END IF;

  PERFORM set_config('vk.employer_profile_rpc', 'off', true);
  RETURN v_result;
END;
$$;

-- ─── 7) tulajdonos: függő kérelem visszavonása ───
CREATE OR REPLACE FUNCTION public.vk_employer_withdraw_profile_request()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_emp   public.vk_employers;
  v_req   public.vk_employer_profile_requests;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_emp FROM public.vk_employers WHERE owner_user_id = v_actor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'employer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_emp.status = 'suspended' THEN
    RAISE EXCEPTION 'employer_suspended' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_req FROM public.vk_employer_profile_requests WHERE employer_id = v_emp.id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_request_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM set_config('vk.employer_profile_rpc', 'on', true);
  UPDATE public.vk_employer_profile_requests SET status = 'withdrawn', decided_at = now(), decision_reason = 'withdrawn_by_owner'
   WHERE id = v_req.id;
  INSERT INTO public.vk_employer_profile_events (employer_id, request_id, actor_user_id, actor_kind, event, reason)
  VALUES (v_emp.id, v_req.id, v_actor, 'owner', 'review_withdrawn', 'withdrawn_by_owner');
  PERFORM set_config('vk.employer_profile_rpc', 'off', true);
  RETURN true;
END;
$$;

-- ─── 8) admin: kérelem jóváhagyása / indokolt elutasítása ───
CREATE OR REPLACE FUNCTION public.vk_admin_review_employer_profile_request(
  p_request_id uuid,
  p_approve    boolean,
  p_reason     text DEFAULT NULL
)
RETURNS public.vk_employer_profile_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor  uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_req    public.vk_employer_profile_requests;
  v_emp    public.vk_employers;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_actor AND role = 'admin') THEN
    RAISE EXCEPTION 'not_admin' USING ERRCODE = '42501';
  END IF;
  IF p_approve IS NULL THEN
    RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023';
  END IF;
  IF NOT p_approve AND (v_reason IS NULL OR char_length(v_reason) < 10) THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'reason_too_long' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_req FROM public.vk_employer_profile_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_request_not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_emp FROM public.vk_employers WHERE id = v_req.employer_id FOR UPDATE;
  IF v_emp.owner_user_id = v_actor THEN
    RAISE EXCEPTION 'self_review_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid_transition' USING ERRCODE = '22023';
  END IF;
  IF p_approve AND v_emp.status <> 'approved' THEN
    RAISE EXCEPTION 'employer_not_approved' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('vk.employer_profile_rpc', 'on', true);
  IF p_approve THEN
    UPDATE public.vk_employers
       SET organization_name = v_req.proposed_organization_name, website_url = v_req.proposed_website_url
     WHERE id = v_emp.id;
  END IF;
  UPDATE public.vk_employer_profile_requests
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = v_actor, decided_at = now(), decision_reason = v_reason
   WHERE id = v_req.id
  RETURNING * INTO v_req;
  INSERT INTO public.vk_employer_profile_events (employer_id, request_id, actor_user_id, actor_kind, event, changed_fields, old_values, new_values, reason)
  VALUES (v_emp.id, v_req.id, v_actor, 'admin', CASE WHEN p_approve THEN 'review_approved' ELSE 'review_rejected' END,
          CASE WHEN p_approve THEN
            (CASE WHEN v_emp.organization_name IS DISTINCT FROM v_req.proposed_organization_name THEN ARRAY['organization_name'] ELSE '{}'::text[] END)
            || (CASE WHEN v_emp.website_url IS DISTINCT FROM v_req.proposed_website_url THEN ARRAY['website_url'] ELSE '{}'::text[] END)
          ELSE '{}'::text[] END,
          CASE WHEN p_approve THEN jsonb_build_object('organization_name', v_emp.organization_name, 'website_url', v_emp.website_url) ELSE '{}'::jsonb END,
          CASE WHEN p_approve THEN jsonb_build_object('organization_name', v_req.proposed_organization_name, 'website_url', v_req.proposed_website_url) ELSE '{}'::jsonb END,
          v_reason);
  PERFORM set_config('vk.employer_profile_rpc', 'off', true);
  RETURN v_req;
END;
$$;

REVOKE ALL ON FUNCTION public.vk_employer_update_profile(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_employer_update_profile(text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.vk_employer_withdraw_profile_request() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_employer_withdraw_profile_request() TO authenticated;
REVOKE ALL ON FUNCTION public.vk_admin_review_employer_profile_request(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_admin_review_employer_profile_request(uuid, boolean, text) TO authenticated;

COMMIT;

-- ============================================================================
-- GENERÁLT FÁJL – ne szerkeszd kézzel. Forrás: scripts/vk-release/build-launch-delta-tx.mjs
-- Védett Karrier 1.0 nyilvános indulás – DB-delta (16 migráció, 20261223000000…20261231000300) EGYETLEN tranzakcióban.
-- Alap: production A szakasz (utolsó verzió 20261215000000). Additív; a régi (0a57e17) kód a deltával kompatibilis
-- (bizonyíték: rollback-kompatibilitási teszt, docs/vedett-karrier/launch/PRODUCTION_ROLLBACK_PLAN.md).
--   supabase/migrations/20261223000000_vedett_karrier_expert_validation.sql  sha256=357f51b2a744d33274bc3e0e7e29f63435dd69f3b8968a75e171d2542ddf363f
--   supabase/migrations/20261223000100_vedett_karrier_uncertain_answers.sql  sha256=afa6c70991dc5497ab8f4296f1d683bee3c1923d13dc65e56a1e6c8978a30fcf
--   supabase/migrations/20261223000200_vedett_karrier_pilot.sql  sha256=7f1edaaec65d46f28c5b0e98ad57746cc1876ee6028215ea5a7a3d0afe7fb474
--   supabase/migrations/20261229000000_vedett_karrier_validation_workspace.sql  sha256=9bba6348da08066f2a95b9848b866f9a8f7ab52b5f06560f750cc79dce21a135
--   supabase/migrations/20261229000200_vedett_karrier_preferencialap_v2.sql  sha256=cf8b38cae288594e4321f4acc3b8c2a9d0cd29e2f895011fdaa06605ad55d389
--   supabase/migrations/20261229000300_vedett_karrier_discovery_plan_saved.sql  sha256=b32d0a798d332a6cdf5a6376213248ca3ac5299df419bf4a07a0baed20d4a924
--   supabase/migrations/20261229000400_vedett_karrier_admin_pilot.sql  sha256=6d64e1f6dd76b71da0f22fa8052a205dc6e2552c1c19ea7db826d42df03a6a95
--   supabase/migrations/20261229000500_vedett_karrier_f21_security_hardening.sql  sha256=e611d9870695cae3660f217355114c2fb439987114ed91ff033fbd037534d3be
--   supabase/migrations/20261230000000_vedett_karrier_employer_profile_edit.sql  sha256=38976f18927a42e6538989e6e08bfe43b1d69be9116f4f57d2d4cb1e0ed6551e
--   supabase/migrations/20261230000001_vedett_karrier_validation_search_bulk.sql  sha256=bd9917b8000ebc6ce9e07f66bdda31cd7af92f4cf4d8f1853b62710b8a1634b2
--   supabase/migrations/20261230000200_vedett_karrier_truncate_hardening.sql  sha256=1fa7761ea5f015b60cac1e6bf5a47af36920b0ff844031aa66c73a4fb80f0d61
--   supabase/migrations/20261231000000_vedett_karrier_launch_mode.sql  sha256=0d35d079ad58697ab049d62f5755d18634ce8b3c5f86b78729b51efd8bc2f84d
--   supabase/migrations/20261231000010_vedett_karrier_w1_security_hardening.sql  sha256=2ff9c8de680e95fdee1c93f631826cc39cf65038cd1428bb485fbe664b78975f
--   supabase/migrations/20261231000200_vedett_karrier_w3_share_token_hash.sql  sha256=4d58f6fd721649a67b9502e5be43cc444af9c9c4ce26a3412fcf2c076ef328a2
--   supabase/migrations/20261231000210_vedett_karrier_w3_opportunity_reports.sql  sha256=9e2bdb0fa09632d72878c39cd15fc24d77f587a3f34b6694efc89e322eacdfc5
--   supabase/migrations/20261231000300_vedett_karrier_w4_moderation_review.sql  sha256=b8d88d7d090c885cb95b6c638bd6746c16613d30a8e2310567136ae9d18f9ee2
-- ============================================================================
\set ON_ERROR_STOP 1
BEGIN;
-- >>>>> előellenőrzés
DO $vkpre$
DECLARE v_missing int; v_present text; v_open int;
BEGIN
  SELECT count(*) INTO v_missing FROM unnest(ARRAY['20261211000000','20261211000050','20261211000060','20261212000000','20261212000100','20261212000200','20261213000000','20261214000000','20261215000000']) x(v)
   WHERE NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations m WHERE m.version = x.v);
  IF v_missing > 0 THEN RAISE EXCEPTION 'precheck: az A szakasz % verziója hiányzik – nem a várt production alap', v_missing; END IF;
  SELECT string_agg(m.version, ',') INTO v_present FROM supabase_migrations.schema_migrations m WHERE m.version = ANY(ARRAY['20261223000000','20261223000100','20261223000200','20261229000000','20261229000200','20261229000300','20261229000400','20261229000500','20261230000000','20261230000001','20261230000200','20261231000000','20261231000010','20261231000200','20261231000210','20261231000300']);
  IF v_present IS NOT NULL THEN RAISE EXCEPTION 'precheck: a delta részben már telepítve (%): ismételt futtatás tilos, külön folytatási döntés kell', v_present; END IF;
  SELECT count(*) INTO v_open FROM public.vk_settings WHERE enabled;
  IF v_open > 0 THEN RAISE EXCEPTION 'precheck: % funkciókapcsoló nyitva – a delta csak zárt kapukkal telepíthető', v_open; END IF;
END $vkpre$;

-- >>>>> supabase/migrations/20261223000000_vedett_karrier_expert_validation.sql
-- =============================================================================
-- Védett Karrier – F9 szakértői validációs rendszer (ADDITÍV, elkülönített)
--
-- Új objektumok (vk_validation_* és vk_is_validation_expert); meglévő táblát/policyt NEM módosít,
-- más modult (Védett Család, Útvonal stb.) nem érint. Production-alkalmazás: TILOS külön jóváhagyás nélkül.
--
--  • vk_validation_experts     – szakértői jogosultság: CSAK admin adhatja, automatikusan senki nem kapja meg
--  • vk_validation_batches     – validációs csomag (adatkészlet-verzió, csomag-sha256)
--  • vk_validation_items       – tétel stabil azonosítóval (item_key = a CSV sor_id-ja), forrással, bizonytalansággal
--  • vk_validation_decisions   – szakértői döntés: APPEND-ONLY, verziózott (új döntés = új verzió)
--  • vk_validation_events      – eseménynapló: APPEND-ONLY, csak trigger írja
--  • vk_validation_bulk_decide – tömeges döntés CSAK homogén tételcsoportra (azonos aldimenzió, forráselem, transzformáció)
--
-- Fail-closed: minden tábla RLS alatt; anon semmit nem lát; a döntés szerzője mindig auth.uid().
-- =============================================================================


CREATE TABLE IF NOT EXISTS public.vk_validation_experts (
  user_id      uuid        PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  competences  text[]      NOT NULL DEFAULT '{}' CHECK (competences <@ ARRAY['environment','skills','ergonomics','labour_market','accessibility']::text[]),
  is_active    boolean     NOT NULL DEFAULT true,
  granted_by   uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  granted_at   timestamptz NOT NULL DEFAULT now(),
  note         text        CHECK (note IS NULL OR length(note) <= 500)
);

CREATE OR REPLACE FUNCTION public.vk_is_validation_expert()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.vk_validation_experts WHERE user_id = auth.uid() AND is_active);
$$;
REVOKE ALL ON FUNCTION public.vk_is_validation_expert() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_is_validation_expert() TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.vk_validation_batches (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text        NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
  title_hu         text        NOT NULL CHECK (length(title_hu) BETWEEN 3 AND 200),
  dataset_id       text        NOT NULL,
  dataset_version  text        NOT NULL CHECK (dataset_version ~ '^\d+\.\d+\.\d+$'),
  package_sha256   text        NOT NULL CHECK (package_sha256 ~ '^[0-9a-f]{64}$'),
  status           text        NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_by       uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.vk_validation_items (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id           uuid        NOT NULL REFERENCES public.vk_validation_batches(id) ON DELETE RESTRICT,
  item_key           text        NOT NULL CHECK (item_key ~ '^[0-9a-f]{12}$'),
  item_type          text        NOT NULL CHECK (item_type IN ('environment','skill')),
  job_family_slug    text        NOT NULL,
  sub_dimension_code text        REFERENCES public.vkmm_sub_dimensions(code) ON DELETE RESTRICT,
  skill_code         text,
  proposed_value     jsonb,
  data_status        text        NOT NULL CHECK (data_status IN ('value','unknown')),
  provenance_kind    text        NOT NULL,
  source_id          text,
  source_element     text,
  source_value       jsonb,
  transformation     text,
  uncertainty        text        CHECK (uncertainty IS NULL OR uncertainty IN ('low','medium','high')),
  method_category    smallint    CHECK (method_category IS NULL OR method_category BETWEEN 1 AND 5),
  notes              text,
  row_checksum       text        NOT NULL CHECK (row_checksum ~ '^[0-9a-f]{16}$'),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch_id, item_key),
  CHECK ((item_type = 'environment' AND sub_dimension_code IS NOT NULL AND skill_code IS NULL)
      OR (item_type = 'skill' AND skill_code IS NOT NULL AND sub_dimension_code IS NULL)),
  CHECK (data_status = 'value' OR proposed_value IS NULL)          -- ismeretlen tételnek nincs (0) értéke
);
CREATE INDEX IF NOT EXISTS vk_validation_items_batch_idx ON public.vk_validation_items (batch_id, job_family_slug, sub_dimension_code);

CREATE TABLE IF NOT EXISTS public.vk_validation_decisions (
  id              bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id         uuid        NOT NULL REFERENCES public.vk_validation_items(id) ON DELETE RESTRICT,
  expert_user_id  uuid        NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  decision        text        NOT NULL CHECK (decision IN ('JOVAHAGY','MODOSIT','ELUTASIT','NEM_MEGHATAROZHATO','TOVABBI_INFO','MAS_KOMPETENCIA')),
  proposed_value  jsonb,
  rationale       text        CHECK (rationale IS NULL OR length(rationale) BETWEEN 3 AND 2000),
  source_note     text        CHECK (source_note IS NULL OR length(source_note) <= 1000),
  version         integer     NOT NULL DEFAULT 1 CHECK (version >= 1),
  via_bulk        boolean     NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, expert_user_id, version)
);
CREATE INDEX IF NOT EXISTS vk_validation_decisions_item_idx ON public.vk_validation_decisions (item_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.vk_validation_events (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor       uuid,
  event_type  text        NOT NULL CHECK (event_type IN ('decision_created','bulk_decision','batch_created','batch_closed')),
  batch_id    uuid,
  item_id     uuid,
  detail      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ─── döntés-ellenőrzés (BEFORE INSERT): szerző = auth.uid(), nyitott csomag, kötelező mezők, értéktartomány, verzió ───
CREATE OR REPLACE FUNCTION public.vk_validation_decision_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE it public.vk_validation_items; st text; sd public.vkmm_sub_dimensions; v jsonb;
BEGIN
  IF auth.uid() IS NULL OR NEW.expert_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'vk_validation: a döntés szerzője csak a bejelentkezett szakértő lehet' USING ERRCODE = '42501';
  END IF;
  IF NOT public.vk_is_validation_expert() THEN
    RAISE EXCEPTION 'vk_validation: nincs szakértői jogosultság' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO it FROM public.vk_validation_items WHERE id = NEW.item_id;
  SELECT status INTO st FROM public.vk_validation_batches WHERE id = it.batch_id;
  IF st IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'vk_validation: a csomag lezárva' USING ERRCODE = 'P0001'; END IF;
  IF NEW.decision <> 'MODOSIT' AND NEW.proposed_value IS NOT NULL THEN
    RAISE EXCEPTION 'vk_validation: javasolt érték csak MODOSIT döntésnél adható' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.decision = 'MODOSIT' AND NEW.proposed_value IS NULL THEN
    RAISE EXCEPTION 'vk_validation: MODOSIT döntéshez javasolt érték kötelező' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.decision <> 'JOVAHAGY' AND NEW.rationale IS NULL THEN
    RAISE EXCEPTION 'vk_validation: % döntéshez indoklás kötelező', NEW.decision USING ERRCODE = 'P0001';
  END IF;
  IF NEW.decision = 'JOVAHAGY' AND it.data_status = 'unknown' THEN
    RAISE EXCEPTION 'vk_validation: ismeretlen (érték nélküli) tétel nem hagyható jóvá – NEM_MEGHATAROZHATO vagy MODOSIT' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.decision = 'JOVAHAGY' AND (it.uncertainty = 'high' OR it.provenance_kind = 'professional_inference') AND NEW.source_note IS NULL THEN
    RAISE EXCEPTION 'vk_validation: magas bizonytalanságú / következtetett tétel jóváhagyásához forrásmegjegyzés kötelező' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.decision = 'MODOSIT' THEN
    IF it.item_type = 'environment' THEN
      SELECT * INTO sd FROM public.vkmm_sub_dimensions WHERE code = it.sub_dimension_code;
      v := NEW.proposed_value;
      IF NOT (
        (sd.value_type = 'ordinal' AND jsonb_typeof(v) = 'number' AND (v)::text ~ '^\d+$' AND (v)::int BETWEEN sd.ordinal_min AND sd.ordinal_max)
        OR (sd.value_type = 'categorical' AND jsonb_typeof(v) = 'string' AND sd.categorical_options_json ? (v #>> '{}'))
        OR (sd.value_type = 'frequency' AND jsonb_typeof(v) = 'string' AND sd.frequency_options_json ? (v #>> '{}'))
        OR (sd.value_type = 'boolean' AND jsonb_typeof(v) = 'boolean')
      ) THEN RAISE EXCEPTION 'vk_validation: a javasolt érték kívül esik az aldimenzió (%) értéktartományán', it.sub_dimension_code USING ERRCODE = 'P0001'; END IF;
    ELSIF NOT (jsonb_typeof(NEW.proposed_value) = 'string' AND NEW.proposed_value #>> '{}' IN ('core','preferred','trainable')) THEN
      RAISE EXCEPTION 'vk_validation: képességkapcsolat javasolt értéke core | preferred | trainable' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  NEW.version := COALESCE((SELECT max(version) FROM public.vk_validation_decisions WHERE item_id = NEW.item_id AND expert_user_id = NEW.expert_user_id), 0) + 1;
  NEW.created_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.vk_validation_decision_log()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.vk_validation_events (actor, event_type, batch_id, item_id, detail)
  SELECT NEW.expert_user_id, CASE WHEN NEW.via_bulk THEN 'bulk_decision' ELSE 'decision_created' END, i.batch_id, NEW.item_id,
         jsonb_build_object('decision', NEW.decision, 'version', NEW.version, 'decision_id', NEW.id)
  FROM public.vk_validation_items i WHERE i.id = NEW.item_id;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.vk_validation_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'vk_validation: % tábla append-only (UPDATE/DELETE tiltott)', TG_TABLE_NAME USING ERRCODE = '42501'; END $$;

DROP TRIGGER IF EXISTS trg_vk_validation_decision_guard ON public.vk_validation_decisions;
CREATE TRIGGER trg_vk_validation_decision_guard BEFORE INSERT ON public.vk_validation_decisions FOR EACH ROW EXECUTE FUNCTION public.vk_validation_decision_guard();
DROP TRIGGER IF EXISTS trg_vk_validation_decision_log ON public.vk_validation_decisions;
CREATE TRIGGER trg_vk_validation_decision_log AFTER INSERT ON public.vk_validation_decisions FOR EACH ROW EXECUTE FUNCTION public.vk_validation_decision_log();
DROP TRIGGER IF EXISTS trg_vk_validation_decisions_append_only ON public.vk_validation_decisions;
CREATE TRIGGER trg_vk_validation_decisions_append_only BEFORE UPDATE OR DELETE ON public.vk_validation_decisions FOR EACH ROW EXECUTE FUNCTION public.vk_validation_append_only();
DROP TRIGGER IF EXISTS trg_vk_validation_events_append_only ON public.vk_validation_events;
CREATE TRIGGER trg_vk_validation_events_append_only BEFORE UPDATE OR DELETE ON public.vk_validation_events FOR EACH ROW EXECUTE FUNCTION public.vk_validation_append_only();
DROP TRIGGER IF EXISTS trg_vk_validation_items_append_only ON public.vk_validation_items;
CREATE TRIGGER trg_vk_validation_items_append_only BEFORE UPDATE ON public.vk_validation_items FOR EACH ROW EXECUTE FUNCTION public.vk_validation_append_only();

-- ─── tömeges döntés: csak homogén csoport, explicit döntés, legfeljebb 200 tétel; a guard minden sort ellenőriz ───
CREATE OR REPLACE FUNCTION public.vk_validation_bulk_decide(p_item_ids uuid[], p_decision text, p_rationale text, p_source_note text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE n int; groups int; missing int;
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('JOVAHAGY','ELUTASIT','NEM_MEGHATAROZHATO') THEN
    RAISE EXCEPTION 'vk_validation: tömegesen csak JOVAHAGY / ELUTASIT / NEM_MEGHATAROZHATO adható (MODOSIT soronként)' USING ERRCODE = 'P0001';
  END IF;
  n := coalesce(array_length(p_item_ids, 1), 0);
  IF n < 2 OR n > 200 THEN RAISE EXCEPTION 'vk_validation: tömeges döntés 2–200 tételre' USING ERRCODE = 'P0001'; END IF;
  IF p_rationale IS NULL OR length(p_rationale) < 3 THEN RAISE EXCEPTION 'vk_validation: tömeges döntéshez indoklás kötelező' USING ERRCODE = 'P0001'; END IF;
  SELECT n - count(*) INTO missing FROM public.vk_validation_items WHERE id = ANY(p_item_ids);
  IF missing <> 0 THEN RAISE EXCEPTION 'vk_validation: ismeretlen vagy nem látható tétel a listában' USING ERRCODE = 'P0001'; END IF;
  SELECT count(DISTINCT (batch_id, item_type, coalesce(sub_dimension_code, skill_code), coalesce(source_element, '∅'), coalesce(transformation, '∅'), data_status))
    INTO groups FROM public.vk_validation_items WHERE id = ANY(p_item_ids);
  IF groups <> 1 THEN
    RAISE EXCEPTION 'vk_validation: a tételek nem homogének (azonos csomag, aldimenzió, forráselem, transzformáció és adatállapot szükséges)' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.vk_validation_decisions (item_id, expert_user_id, decision, rationale, source_note, via_bulk)
  SELECT id, auth.uid(), p_decision, p_rationale, p_source_note, true FROM public.vk_validation_items WHERE id = ANY(p_item_ids);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.vk_validation_bulk_decide(uuid[], text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_validation_bulk_decide(uuid[], text, text, text) TO authenticated;

-- ─── aktuális döntés tételenként és szakértőnként (legutóbbi verzió) – RLS a forrástáblákon érvényes ───
CREATE OR REPLACE VIEW public.vk_validation_current_decisions WITH (security_invoker = true) AS
  SELECT DISTINCT ON (item_id, expert_user_id) id, item_id, expert_user_id, decision, proposed_value, rationale, source_note, version, via_bulk, created_at
  FROM public.vk_validation_decisions ORDER BY item_id, expert_user_id, version DESC;

-- ─── RLS ───
ALTER TABLE public.vk_validation_experts   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vk_validation_batches   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vk_validation_items     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vk_validation_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vk_validation_events    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.vk_validation_experts, public.vk_validation_batches, public.vk_validation_items,
              public.vk_validation_decisions, public.vk_validation_events, public.vk_validation_current_decisions FROM anon, PUBLIC;
GRANT SELECT ON public.vk_validation_experts, public.vk_validation_batches, public.vk_validation_items,
                public.vk_validation_decisions, public.vk_validation_events, public.vk_validation_current_decisions TO authenticated;
GRANT INSERT ON public.vk_validation_decisions TO authenticated;
GRANT INSERT, UPDATE ON public.vk_validation_experts TO authenticated;       -- RLS: csak admin

DROP POLICY IF EXISTS vk_val_experts_read ON public.vk_validation_experts;
CREATE POLICY vk_val_experts_read ON public.vk_validation_experts FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS vk_val_experts_admin_insert ON public.vk_validation_experts;
CREATE POLICY vk_val_experts_admin_insert ON public.vk_validation_experts FOR INSERT TO authenticated WITH CHECK (public.is_admin() AND granted_by = auth.uid());
DROP POLICY IF EXISTS vk_val_experts_admin_update ON public.vk_validation_experts;
CREATE POLICY vk_val_experts_admin_update ON public.vk_validation_experts FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS vk_val_batches_read ON public.vk_validation_batches;
CREATE POLICY vk_val_batches_read ON public.vk_validation_batches FOR SELECT TO authenticated USING (public.vk_is_validation_expert() OR public.is_admin());
DROP POLICY IF EXISTS vk_val_items_read ON public.vk_validation_items;
CREATE POLICY vk_val_items_read ON public.vk_validation_items FOR SELECT TO authenticated USING (public.vk_is_validation_expert() OR public.is_admin());
DROP POLICY IF EXISTS vk_val_decisions_read ON public.vk_validation_decisions;
CREATE POLICY vk_val_decisions_read ON public.vk_validation_decisions FOR SELECT TO authenticated USING (public.vk_is_validation_expert() OR public.is_admin());
DROP POLICY IF EXISTS vk_val_decisions_insert ON public.vk_validation_decisions;
CREATE POLICY vk_val_decisions_insert ON public.vk_validation_decisions FOR INSERT TO authenticated
  WITH CHECK (expert_user_id = auth.uid() AND public.vk_is_validation_expert());
DROP POLICY IF EXISTS vk_val_events_read ON public.vk_validation_events;
CREATE POLICY vk_val_events_read ON public.vk_validation_events FOR SELECT TO authenticated USING (public.vk_is_validation_expert() OR public.is_admin());



-- >>>>> supabase/migrations/20261223000100_vedett_karrier_uncertain_answers.sql
-- =============================================================================
-- Védett Karrier – F11 bizonytalan válaszok (ADDITÍV). A meglévő adatok jelentése nem változik.
--  • career_profile_dimensions.unknown_reason: NULL = a korábbi jelentés („Nem tudom / még nincs tapasztalatom”);
--    'dont_know' | 'depends' | 'prefer_not' csak is_unknown = true mellett adható. A kompatibilitási motor továbbra is
--    is_unknown alapján dönt → „nincs megadott igény” (soha nem negatív, nem nulla, nem hozzájárulás).
--  • vk_job_role_env_unknowns: a munkáltató jelezheti, hogy egy körülményt nem tud megadni ('dont_know') vagy az
--    helyzettől függ ('varies'). A job_role_env_values „pontosan egy érték” szabálya változatlan; ilyen aldimenzióhoz
--    nincs értéksor, így a motor „erről nincs adat” (semleges) eredményt ad.
-- =============================================================================

ALTER TABLE public.career_profile_dimensions ADD COLUMN IF NOT EXISTS unknown_reason text;
ALTER TABLE public.career_profile_dimensions DROP CONSTRAINT IF EXISTS ck_cpd_unknown_reason;
ALTER TABLE public.career_profile_dimensions ADD CONSTRAINT ck_cpd_unknown_reason CHECK (
  unknown_reason IS NULL OR (unknown_reason IN ('dont_know', 'depends', 'prefer_not') AND is_unknown));

CREATE TABLE IF NOT EXISTS public.vk_job_role_env_unknowns (
  job_role_id        uuid        NOT NULL REFERENCES public.vk_job_roles(id) ON DELETE CASCADE,
  sub_dimension_code text        NOT NULL REFERENCES public.vkmm_sub_dimensions(code) ON DELETE RESTRICT,
  reason             text        NOT NULL CHECK (reason IN ('dont_know', 'varies')),
  public_note        text        CHECK (public_note IS NULL OR length(public_note) <= 300),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_role_id, sub_dimension_code)
);

-- ugyanarra az aldimenzióra nem lehet egyszerre érték és „nem tudjuk” jelzés
CREATE OR REPLACE FUNCTION public.vk_env_unknown_exclusive() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'vk_job_role_env_unknowns' THEN
    IF EXISTS (SELECT 1 FROM job_role_env_values WHERE job_role_id = NEW.job_role_id AND sub_dimension_code = NEW.sub_dimension_code) THEN
      RAISE EXCEPTION 'vk_env_unknown: ehhez a körülményhez már van megadott érték' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    DELETE FROM vk_job_role_env_unknowns WHERE job_role_id = NEW.job_role_id AND sub_dimension_code = NEW.sub_dimension_code;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_env_unknown_exclusive ON public.vk_job_role_env_unknowns;
CREATE TRIGGER trg_vk_env_unknown_exclusive BEFORE INSERT OR UPDATE ON public.vk_job_role_env_unknowns FOR EACH ROW EXECUTE FUNCTION public.vk_env_unknown_exclusive();
DROP TRIGGER IF EXISTS trg_vk_env_value_clears_unknown ON public.job_role_env_values;
CREATE TRIGGER trg_vk_env_value_clears_unknown BEFORE INSERT OR UPDATE ON public.job_role_env_values FOR EACH ROW EXECUTE FUNCTION public.vk_env_unknown_exclusive();

ALTER TABLE public.vk_job_role_env_unknowns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_job_role_env_unknowns FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vk_job_role_env_unknowns TO authenticated;
-- a munkakör tulajdonosa (jóváhagyott VK-munkáltató) írhat; aktív munkakörnél bárki olvashat (a megjegyzés nyilvános jellegű)
DROP POLICY IF EXISTS vk_env_unknowns_owner_all ON public.vk_job_role_env_unknowns;
CREATE POLICY vk_env_unknowns_owner_all ON public.vk_job_role_env_unknowns FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM vk_job_roles r JOIN vk_employers e ON e.id = r.vk_employer_id WHERE r.id = job_role_id AND e.owner_user_id = auth.uid() AND e.status = 'approved'))
  WITH CHECK (EXISTS (SELECT 1 FROM vk_job_roles r JOIN vk_employers e ON e.id = r.vk_employer_id WHERE r.id = job_role_id AND e.owner_user_id = auth.uid() AND e.status = 'approved'));
DROP POLICY IF EXISTS vk_env_unknowns_public_read_active ON public.vk_job_role_env_unknowns;
CREATE POLICY vk_env_unknowns_public_read_active ON public.vk_job_role_env_unknowns FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM vk_job_roles r WHERE r.id = job_role_id AND r.status = 'active'));



-- >>>>> supabase/migrations/20261223000200_vedett_karrier_pilot.sql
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



-- >>>>> supabase/migrations/20261229000000_vedett_karrier_validation_workspace.sql
-- =============================================================================
-- Védett Karrier – F9 szakértői munkafelület: ellenőrzött CSV-import ELŐNÉZETTEL (ADDITÍV, idempotens)
--
-- A meglévő vk_validation_* objektumokat NEM módosítja (a döntéstípusok – elfogadás, módosítás, elutasítás,
-- ismeretlenként meghagyás = NEM_MEGHATAROZHATO, további vizsgálat = TOVABBI_INFO – már a sémában vannak).
-- Más modult (Védett Család, Útvonal, Tenyésztojás) nem érint.
--
--  • vk_validation_imports        – a feltöltött CSV ellenőrzött előnézete (fájl-hash, érvényes sorok, hibás sorok);
--                                   a sor tartalma rögzítés után nem írható át, csak az állapota léphet
--                                   preview → applied | cancelled irányba (trigger)
--  • vk_validation_apply_import   – az előnézet alkalmazása EGY tranzakcióban (bármely sor hibája → semmi nem mentődik),
--                                   csak a feltöltő szakértő, csak hibátlan és friss előnézetre, ismételt import tiltva
--  • vk_validation_cancel_import  – az előnézet elvetése
--  • egyedi index: ugyanaz a fájl (sha256) szakértőnként és csomagonként legfeljebb egyszer alkalmazható
--
-- Fail-closed: RLS; anon semmit nem lát és nem hajt végre; kliensről UPDATE/DELETE nincs.
-- =============================================================================


CREATE TABLE IF NOT EXISTS public.vk_validation_imports (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id         uuid        NOT NULL REFERENCES public.vk_validation_batches(id) ON DELETE RESTRICT,
  expert_user_id   uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  file_sha256      text        NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  file_name        text        CHECK (file_name IS NULL OR length(file_name) <= 200),
  status           text        NOT NULL DEFAULT 'preview' CHECK (status IN ('preview','applied','cancelled')),
  rows             jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(rows) = 'array' AND jsonb_array_length(rows) <= 2000),
  errors           jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(errors) = 'array' AND jsonb_array_length(errors) <= 500),
  error_count      integer     NOT NULL DEFAULT 0 CHECK (error_count >= 0),
  skipped_count    integer     NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
  unchanged_count  integer     NOT NULL DEFAULT 0 CHECK (unchanged_count >= 0),
  applied_count    integer     CHECK (applied_count IS NULL OR applied_count >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  applied_at       timestamptz,
  CHECK ((status = 'applied') = (applied_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS vk_validation_imports_owner_idx ON public.vk_validation_imports (expert_user_id, batch_id, created_at DESC);
-- ismételt import elleni védelem: azonos tartalmú fájl szakértőnként és csomagonként egyszer alkalmazható
CREATE UNIQUE INDEX IF NOT EXISTS vk_validation_imports_applied_once
  ON public.vk_validation_imports (batch_id, expert_user_id, file_sha256) WHERE status = 'applied';
-- a munkafelület „legutóbbi döntések” listájához
CREATE INDEX IF NOT EXISTS vk_validation_decisions_created_idx ON public.vk_validation_decisions (created_at DESC);

-- ─── az előnézet tartalma nem írható át; csak preview → applied | cancelled állapotváltás ───
CREATE OR REPLACE FUNCTION public.vk_validation_import_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'vk_validation: az importnapló nem törölhető' USING ERRCODE = '42501';
  END IF;
  IF OLD.status <> 'preview' OR NEW.status NOT IN ('applied','cancelled')
     OR NEW.rows IS DISTINCT FROM OLD.rows OR NEW.errors IS DISTINCT FROM OLD.errors
     OR NEW.file_sha256 IS DISTINCT FROM OLD.file_sha256 OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
     OR NEW.expert_user_id IS DISTINCT FROM OLD.expert_user_id OR NEW.error_count IS DISTINCT FROM OLD.error_count
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'vk_validation: az import csak előnézet állapotból zárható le, tartalma nem módosítható' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_validation_import_guard ON public.vk_validation_imports;
CREATE TRIGGER trg_vk_validation_import_guard BEFORE UPDATE OR DELETE ON public.vk_validation_imports
  FOR EACH ROW EXECUTE FUNCTION public.vk_validation_import_guard();

-- ─── beszúráskor a kliens nem állíthatja az időbélyeget / állapotot (az elavulás-ellenőrzés erre épül) ───
CREATE OR REPLACE FUNCTION public.vk_validation_import_stamp()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.created_at := now(); NEW.status := 'preview'; NEW.applied_at := NULL; NEW.applied_count := NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_validation_import_stamp ON public.vk_validation_imports;
CREATE TRIGGER trg_vk_validation_import_stamp BEFORE INSERT ON public.vk_validation_imports
  FOR EACH ROW EXECUTE FUNCTION public.vk_validation_import_stamp();

-- ─── előnézet alkalmazása: egyetlen tranzakció, minden sort a meglévő döntés-guard ellenőriz ───
CREATE OR REPLACE FUNCTION public.vk_validation_apply_import(p_import_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE imp public.vk_validation_imports; r jsonb; n integer := 0; st text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.vk_is_validation_expert() THEN
    RAISE EXCEPTION 'vk_validation: nincs szakértői jogosultság' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO imp FROM public.vk_validation_imports WHERE id = p_import_id FOR UPDATE;
  IF NOT FOUND OR imp.expert_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'vk_validation: az import nem található' USING ERRCODE = '42501';
  END IF;
  IF imp.status <> 'preview' THEN
    RAISE EXCEPTION 'vk_validation: ez az import már le van zárva (%)', imp.status USING ERRCODE = 'P0001';
  END IF;
  IF imp.error_count > 0 THEN
    RAISE EXCEPTION 'vk_validation: hibás sort tartalmazó fájl nem alkalmazható – javítsd és töltsd fel újra' USING ERRCODE = 'P0001';
  END IF;
  IF imp.created_at < now() - interval '2 hours' THEN
    RAISE EXCEPTION 'vk_validation: az előnézet elavult (2 óránál régebbi) – töltsd fel újra a fájlt' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.vk_validation_imports x WHERE x.batch_id = imp.batch_id AND x.expert_user_id = imp.expert_user_id
             AND x.file_sha256 = imp.file_sha256 AND x.status = 'applied') THEN
    RAISE EXCEPTION 'vk_validation: ezt a fájlt már betöltötted – ismételt import elutasítva' USING ERRCODE = 'P0001';
  END IF;
  SELECT status INTO st FROM public.vk_validation_batches WHERE id = imp.batch_id;
  IF st IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'vk_validation: a csomag lezárva' USING ERRCODE = 'P0001'; END IF;

  FOR r IN SELECT value FROM jsonb_array_elements(imp.rows) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.vk_validation_items i WHERE i.id = (r->>'item_id')::uuid AND i.batch_id = imp.batch_id) THEN
      RAISE EXCEPTION 'vk_validation: az importban más csomaghoz tartozó vagy ismeretlen tétel van' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.vk_validation_decisions (item_id, expert_user_id, decision, proposed_value, rationale, source_note, via_bulk)
    VALUES ((r->>'item_id')::uuid, auth.uid(), r->>'decision', NULLIF(r->'proposed_value', 'null'::jsonb),
            NULLIF(r->>'rationale', ''), NULLIF(r->>'source_note', ''), false);
    n := n + 1;
  END LOOP;

  UPDATE public.vk_validation_imports SET status = 'applied', applied_at = now(), applied_count = n WHERE id = p_import_id;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.vk_validation_apply_import(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_validation_apply_import(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.vk_validation_cancel_import(p_import_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'vk_validation: bejelentkezés szükséges' USING ERRCODE = '42501'; END IF;
  UPDATE public.vk_validation_imports SET status = 'cancelled'
   WHERE id = p_import_id AND expert_user_id = auth.uid() AND status = 'preview';
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.vk_validation_cancel_import(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_validation_cancel_import(uuid) TO authenticated;

-- ─── RLS ───
ALTER TABLE public.vk_validation_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_validation_imports FROM anon, PUBLIC;
GRANT SELECT, INSERT ON public.vk_validation_imports TO authenticated;

DROP POLICY IF EXISTS vk_val_imports_read ON public.vk_validation_imports;
CREATE POLICY vk_val_imports_read ON public.vk_validation_imports FOR SELECT TO authenticated
  USING (expert_user_id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS vk_val_imports_insert ON public.vk_validation_imports;
CREATE POLICY vk_val_imports_insert ON public.vk_validation_imports FOR INSERT TO authenticated
  WITH CHECK (expert_user_id = auth.uid() AND public.vk_is_validation_expert() AND status = 'preview'
              AND applied_at IS NULL AND applied_count IS NULL);



-- >>>>> supabase/migrations/20261229000200_vedett_karrier_preferencialap_v2.sql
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


-- >>>>> supabase/migrations/20261229000300_vedett_karrier_discovery_plan_saved.sql
-- =============================================================================
-- Védett Karrier – F17 fejlődési terv + F18 mentett lehetőségek (ADDITÍV, idempotens).
--  • vk_development_steps: a felhasználó SAJÁT, opcionális, szerkeszthető kis lépései. Nem minősít, nem diagnosztizál,
--    nem ígér elhelyezkedést; nincs pontszám vagy rangsor (a position csak a felhasználó által választott sorrend).
--  • vk_saved_opportunities: a felhasználó privát könyvjelzői nyilvános munkalehetőségekre. A munkáltató NEM látja
--    (nincs munkáltatói policy, nincs ATS, nincs jelentkezés-közvetítés).
--  • Mindkét tábla: RLS csak a tulajdonosnak + a meglévő RESTRICTIVE hozzájárulási kapu (vk_personalization_gate),
--    fióktörlés → ON DELETE CASCADE (auth.users), hozzájárulás-visszavonás → a vk_legal_events
--    'personalization_consent_withdrawn' eseményére induló trigger törli a sorokat. A vk_withdraw_personalization()
--    függvény (más munkafolyamatok közös logikája) NEM módosul.
-- =============================================================================

-- 1) Fejlődési terv lépései --------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vk_development_steps (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title_hu        text        NOT NULL CHECK (length(btrim(title_hu)) BETWEEN 1 AND 200),
  note_hu         text        CHECK (note_hu IS NULL OR length(note_hu) <= 1000),
  job_family_slug text        REFERENCES public.job_families(slug) ON DELETE SET NULL,
  skill_code      text        CHECK (skill_code IS NULL OR length(skill_code) <= 100),
  status          text        NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'done', 'paused')),
  position        integer     NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 10000),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vk_development_steps_user ON public.vk_development_steps (user_id, position);

-- Felső korlát felhasználónként (kis lépések; visszaélés és túlméretezés ellen) + updated_at
CREATE OR REPLACE FUNCTION public.vk_development_steps_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('vk_development_steps:' || NEW.user_id::text, 0));
    IF (SELECT count(*) FROM vk_development_steps WHERE user_id = NEW.user_id) >= 30 THEN
      RAISE EXCEPTION 'vk_development_steps: legfeljebb 30 lépés menthető' USING ERRCODE = 'P0001';
    END IF;
  ELSIF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'vk_development_steps: a tulajdonos nem módosítható' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_development_steps_guard ON public.vk_development_steps;
CREATE TRIGGER trg_vk_development_steps_guard BEFORE INSERT OR UPDATE ON public.vk_development_steps
  FOR EACH ROW EXECUTE FUNCTION public.vk_development_steps_guard();

ALTER TABLE public.vk_development_steps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vk_development_steps_owner_select ON public.vk_development_steps;
DROP POLICY IF EXISTS vk_development_steps_owner_insert ON public.vk_development_steps;
DROP POLICY IF EXISTS vk_development_steps_owner_update ON public.vk_development_steps;
DROP POLICY IF EXISTS vk_development_steps_owner_delete ON public.vk_development_steps;
CREATE POLICY vk_development_steps_owner_select ON public.vk_development_steps FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY vk_development_steps_owner_insert ON public.vk_development_steps FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY vk_development_steps_owner_update ON public.vk_development_steps FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY vk_development_steps_owner_delete ON public.vk_development_steps FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- 2) Mentett lehetőségek ----------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vk_saved_opportunities (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  opportunity_id uuid        NOT NULL REFERENCES public.vk_opportunities(id) ON DELETE CASCADE,
  note_hu        text        CHECK (note_hu IS NULL OR length(note_hu) <= 500),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, opportunity_id)
);
CREATE INDEX IF NOT EXISTS idx_vk_saved_opportunities_user ON public.vk_saved_opportunities (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vk_saved_opportunities_opp ON public.vk_saved_opportunities (opportunity_id);

CREATE OR REPLACE FUNCTION public.vk_saved_opportunities_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('vk_saved_opportunities:' || NEW.user_id::text, 0));
    IF (SELECT count(*) FROM vk_saved_opportunities WHERE user_id = NEW.user_id) >= 100 THEN
      RAISE EXCEPTION 'vk_saved_opportunities: legfeljebb 100 lehetőség menthető' USING ERRCODE = 'P0001';
    END IF;
  ELSIF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.opportunity_id IS DISTINCT FROM OLD.opportunity_id THEN
    RAISE EXCEPTION 'vk_saved_opportunities: csak a megjegyzés módosítható' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vk_saved_opportunities_guard ON public.vk_saved_opportunities;
CREATE TRIGGER trg_vk_saved_opportunities_guard BEFORE INSERT OR UPDATE ON public.vk_saved_opportunities
  FOR EACH ROW EXECUTE FUNCTION public.vk_saved_opportunities_guard();

ALTER TABLE public.vk_saved_opportunities ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vk_saved_opportunities_owner_select ON public.vk_saved_opportunities;
DROP POLICY IF EXISTS vk_saved_opportunities_owner_insert ON public.vk_saved_opportunities;
DROP POLICY IF EXISTS vk_saved_opportunities_owner_update ON public.vk_saved_opportunities;
DROP POLICY IF EXISTS vk_saved_opportunities_owner_delete ON public.vk_saved_opportunities;
CREATE POLICY vk_saved_opportunities_owner_select ON public.vk_saved_opportunities FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
-- Csak a hívó számára LÁTHATÓ (nyilvános, aktív) lehetőség menthető: az al-lekérdezés a hívó RLS-ével fut.
CREATE POLICY vk_saved_opportunities_owner_insert ON public.vk_saved_opportunities FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid())
              AND EXISTS (SELECT 1 FROM public.vk_opportunities o WHERE o.id = opportunity_id AND o.status = 'active'));
CREATE POLICY vk_saved_opportunities_owner_update ON public.vk_saved_opportunities FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY vk_saved_opportunities_owner_delete ON public.vk_saved_opportunities FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- 3) Hozzájárulási kapu (ugyanaz a RESTRICTIVE minta, mint a többi személyre szabott VK-táblán) ----------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vk_development_steps', 'vk_saved_opportunities'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS vk_personalization_gate ON public.%I', t);
    EXECUTE format('CREATE POLICY vk_personalization_gate ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated
                    USING (public.vk_personalization_active(auth.uid())) WITH CHECK (public.vk_personalization_ok(auth.uid()))', t);
  END LOOP;
END $$;

REVOKE ALL ON public.vk_development_steps, public.vk_saved_opportunities FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vk_development_steps, public.vk_saved_opportunities TO authenticated;

-- 4) Hozzájárulás visszavonása → a két új tábla sorainak törlése (additív trigger; a visszavonó függvény változatlan)
CREATE OR REPLACE FUNCTION public.vk_discovery_on_consent_withdrawn() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.event_type = 'personalization_consent_withdrawn' AND NEW.user_id IS NOT NULL THEN
    DELETE FROM vk_development_steps WHERE user_id = NEW.user_id;
    DELETE FROM vk_saved_opportunities WHERE user_id = NEW.user_id;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_vk_discovery_on_consent_withdrawn ON public.vk_legal_events;
CREATE TRIGGER trg_vk_discovery_on_consent_withdrawn AFTER INSERT ON public.vk_legal_events
  FOR EACH ROW WHEN (NEW.event_type = 'personalization_consent_withdrawn')
  EXECUTE FUNCTION public.vk_discovery_on_consent_withdrawn();

REVOKE ALL ON FUNCTION public.vk_development_steps_guard(), public.vk_saved_opportunities_guard(),
  public.vk_discovery_on_consent_withdrawn() FROM PUBLIC, anon, authenticated;



-- >>>>> supabase/migrations/20261229000400_vedett_karrier_admin_pilot.sql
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



-- >>>>> supabase/migrations/20261229000500_vedett_karrier_f21_security_hardening.sql
-- =============================================================================
-- Védett Karrier – F21 biztonsági javítások (a negatív tesztcsomag bizonyított hibái alapján)
-- ADDITÍV, IDEMPOTENS. Más modul (Védett Család, Védett Útvonal, Tenyésztojás) objektumait nem érinti.
--
-- 1) vk_compatibility_results: a sor career_profile_id-ja csak a sor felhasználójának saját karrierprofilja lehet.
--    Hiba (scripts/vk-test-env/security-negative-f21.mjs, C-csoport): egy munkakereső a SAJÁT eredménysorát egy MÁSIK
--    felhasználó karrierprofil-azonosítójára köthette (az RLS csak a user_id-t ellenőrizte). Olvasási szivárgás nem volt,
--    de az idegen profil törlése kaszkádolva törölte volna a más felhasználó sorát (adatintegritási BOLA).
--    Ugyanaz a minta, mint a work_preference_documents career_profile_owner_mismatch ellenőrzése.
--
-- 2) Fióktörlés: a szakértői döntés (vk_validation_decisions.expert_user_id ON DELETE RESTRICT) megakasztotta a szakértő
--    fiókjának törlését („Database error deleting user”, L-csoport). Javítás: a döntés szakmai nyoma megmarad, a
--    személyazonosító leválik (ON DELETE SET NULL), a vk_validation_events.actor szintén (NOT VALID FK: a meglévő sorokat
--    nem ellenőrzi, az új sorokra és a kaszkádra érvényes). Az append-only védelem változatlan, egyetlen kivétellel:
--    az FK-kaszkád csak a felhasználói azonosítót állíthatja NULL-ra, minden más oszlop változatlansága mellett
--    (ugyanaz a minta, mint a vk_legal_events és a vk_employer_status_events esetében).
-- =============================================================================


-- ─── 1) kompatibilitási eredmény – profiltulajdonos-egyezés ───
CREATE OR REPLACE FUNCTION public.vk_compat_result_owner_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.career_profiles p WHERE p.id = NEW.career_profile_id AND p.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'career_profile_owner_mismatch' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.vk_compat_result_owner_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vk_compat_result_owner_guard ON public.vk_compatibility_results;
CREATE TRIGGER trg_vk_compat_result_owner_guard
  BEFORE INSERT OR UPDATE OF user_id, career_profile_id ON public.vk_compatibility_results
  FOR EACH ROW EXECUTE FUNCTION public.vk_compat_result_owner_guard();

-- ─── 2) szakértői döntések / események – a fióktörlés nem akadhat el ───
ALTER TABLE public.vk_validation_decisions ALTER COLUMN expert_user_id DROP NOT NULL;
ALTER TABLE public.vk_validation_decisions DROP CONSTRAINT IF EXISTS vk_validation_decisions_expert_user_id_fkey;
ALTER TABLE public.vk_validation_decisions
  ADD CONSTRAINT vk_validation_decisions_expert_user_id_fkey FOREIGN KEY (expert_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.vk_validation_events DROP CONSTRAINT IF EXISTS vk_validation_events_actor_fkey;
ALTER TABLE public.vk_validation_events
  ADD CONSTRAINT vk_validation_events_actor_fkey FOREIGN KEY (actor) REFERENCES auth.users(id) ON DELETE SET NULL NOT VALID;

CREATE OR REPLACE FUNCTION public.vk_validation_history_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- Egyetlen kivétel: fióktörlés FK-kaszkádja – csak a felhasználói azonosító lesz NULL, minden más változatlan.
  -- (A táblánkénti ágak beágyazottak: a PL/pgSQL a nem létező NEW/OLD-mezőkre hivatkozó kifejezést nem értékelheti ki.)
  IF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'vk_validation_decisions' THEN
      IF OLD.expert_user_id IS NOT NULL AND NEW.expert_user_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.expert_user_id)
         AND (NEW.id, NEW.item_id, NEW.decision, NEW.proposed_value, NEW.rationale, NEW.source_note, NEW.version, NEW.via_bulk, NEW.created_at)
             IS NOT DISTINCT FROM (OLD.id, OLD.item_id, OLD.decision, OLD.proposed_value, OLD.rationale, OLD.source_note, OLD.version, OLD.via_bulk, OLD.created_at) THEN
        RETURN NEW;
      END IF;
    ELSIF TG_TABLE_NAME = 'vk_validation_events' THEN
      IF OLD.actor IS NOT NULL AND NEW.actor IS NULL
         AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.actor)
         AND (NEW.id, NEW.event_type, NEW.batch_id, NEW.item_id, NEW.detail, NEW.created_at)
             IS NOT DISTINCT FROM (OLD.id, OLD.event_type, OLD.batch_id, OLD.item_id, OLD.detail, OLD.created_at) THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  RAISE EXCEPTION 'vk_validation: % tábla append-only (UPDATE/DELETE tiltott)', TG_TABLE_NAME USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION public.vk_validation_history_append_only() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vk_validation_decisions_append_only ON public.vk_validation_decisions;
CREATE TRIGGER trg_vk_validation_decisions_append_only BEFORE UPDATE OR DELETE ON public.vk_validation_decisions
  FOR EACH ROW EXECUTE FUNCTION public.vk_validation_history_append_only();
DROP TRIGGER IF EXISTS trg_vk_validation_events_append_only ON public.vk_validation_events;
CREATE TRIGGER trg_vk_validation_events_append_only BEFORE UPDATE OR DELETE ON public.vk_validation_events
  FOR EACH ROW EXECUTE FUNCTION public.vk_validation_history_append_only();



-- >>>>> supabase/migrations/20261230000000_vedett_karrier_employer_profile_edit.sql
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



-- >>>>> supabase/migrations/20261230000001_vedett_karrier_validation_search_bulk.sql
-- =============================================================================
-- Védett Karrier – F9 munkafelület: adatbázis-oldali szűrés/lapozás és tömeges „további vizsgálat”
-- ADDITÍV, IDEMPOTENS. Új tábla nincs; meglévő policyt nem módosít.
--
-- 1) vk_validation_search_items(): a lista szűrése, keresése, rendezése és lapozása a DB-ben (eddig a csomag minden tételét
--    memóriába töltötte a szerver). SECURITY INVOKER: a vk_validation_items / vk_validation_decisions RLS-e érvényes
--    (nem szakértő és nem admin hívó üres eredményt kap). A „saját állapot” a hívó (auth.uid()) legutóbbi döntéséből számol.
--    A szabad szöveges keresés kis-/nagybetű- és ékezetfüggetlen (vk__fold), ugyanazokban a mezőkben, mint korábban.
-- 2) vk_validation_facets(), vk_validation_progress(): szűrőlisták és saját előrehaladás összesítve (szintén INVOKER).
-- 3) vk_validation_bulk_decide(): bővítés – tömegesen „további vizsgálat” (TOVABBI_INFO) is adható. Ez nem állít értéket,
--    ezért nem kell homogén csoport, de csak egy csomagon belül, és legalább 10 karakteres indoklás kötelező. A többi
--    tömeges döntés szabálya változatlan (homogén csoport, 2–200 tétel, indoklás). A döntés-guard minden sort ellenőriz.
-- =============================================================================


-- ékezet- és kisbetű-független összehasonlítási alak (a model.ts norm() megfelelője a gyakori latin betűkre)
CREATE OR REPLACE FUNCTION public.vk__fold(p text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = public, pg_temp AS $$
  SELECT translate(lower(coalesce(p, '')),
    'áàâäãåāăąéèêëēėęěíìîïīįóòôöõőøōúùûüűūůųýÿçćčďđğłńňñřśšşťţźżž',
    'aaaaaaaaaeeeeeeeeiiiiiiooooooooouuuuuuuuyycccddglnnnrsssttzzz')
$$;
REVOKE ALL ON FUNCTION public.vk__fold(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk__fold(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.vk__validation_state(p_decision text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p_decision IS NULL THEN 'pending' WHEN p_decision = 'JOVAHAGY' THEN 'accepted' WHEN p_decision = 'MODOSIT' THEN 'modified'
              WHEN p_decision = 'ELUTASIT' THEN 'rejected' WHEN p_decision = 'NEM_MEGHATAROZHATO' THEN 'unknown_kept' ELSE 'review' END
$$;
REVOKE ALL ON FUNCTION public.vk__validation_state(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk__validation_state(text) TO authenticated, service_role;

-- a saját döntés gyors kikereséséhez (tételenként és szakértőnként a legutóbbi verzió)
CREATE INDEX IF NOT EXISTS vk_validation_decisions_item_expert_version_idx
  ON public.vk_validation_decisions (item_id, expert_user_id, version DESC);

-- ─── 1) keresés + szűrés + rendezés + lapozás ───
-- Érvénytelen szűrőérték → üres eredmény helyett hiba (a szerveroldali séma előbb normalizál; ez a DB-oldali védőkorlát).
CREATE OR REPLACE FUNCTION public.vk__validation_search_check(p_status text, p_unc text, p_sort text, p_q text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
BEGIN
  IF p_status IS NOT NULL AND p_status NOT IN ('all', 'pending', 'accepted', 'modified', 'rejected', 'unknown_kept', 'review') THEN
    RAISE EXCEPTION 'vk_validation: érvénytelen állapotszűrő' USING ERRCODE = '22023';
  END IF;
  IF p_unc IS NOT NULL AND p_unc NOT IN ('all', 'low', 'medium', 'high', 'none') THEN
    RAISE EXCEPTION 'vk_validation: érvénytelen bizonytalanság-szűrő' USING ERRCODE = '22023';
  END IF;
  IF p_sort IS NOT NULL AND p_sort NOT IN ('uncertainty', 'family', 'dimension') THEN
    RAISE EXCEPTION 'vk_validation: érvénytelen rendezés' USING ERRCODE = '22023';
  END IF;
  IF char_length(coalesce(p_q, '')) > 80 THEN
    RAISE EXCEPTION 'vk_validation: túl hosszú keresőkifejezés' USING ERRCODE = '22023';
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.vk__validation_search_check(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk__validation_search_check(text, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.vk_validation_search_items(
  p_batch_id  uuid,
  p_q         text DEFAULT NULL,
  p_family    text DEFAULT NULL,
  p_sub       text DEFAULT NULL,
  p_dimension text DEFAULT NULL,
  p_source    text DEFAULT NULL,
  p_status    text DEFAULT 'pending',
  p_unc       text DEFAULT 'all',
  p_sort      text DEFAULT 'uncertainty',
  p_limit     integer DEFAULT 50,
  p_offset    integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH prm AS (
    SELECT public.vk__validation_search_check(p_status, p_unc, p_sort, p_q) AS ok,
           nullif(public.vk__fold(btrim(coalesce(p_q, ''))), '') AS q,
           least(greatest(coalesce(p_limit, 50), 1), 5000) AS lim,
           greatest(coalesce(p_offset, 0), 0) AS off,
           auth.uid() AS uid
  ),
  hits AS (
    SELECT row_number() OVER (ORDER BY
             CASE WHEN coalesce(p_sort, 'uncertainty') = 'uncertainty' THEN CASE i.uncertainty WHEN 'high' THEN 0 WHEN 'medium' THEN 1 WHEN 'low' THEN 2 ELSE 3 END END,
             CASE WHEN p_sort = 'family' THEN i.job_family_slug END COLLATE "C",
             CASE WHEN p_sort = 'dimension' THEN coalesce(i.sub_dimension_code, i.skill_code, '') END COLLATE "C",
             i.item_key COLLATE "C") AS ord,
           i.id, public.vk__validation_state(md.decision) AS state,
           CASE WHEN md.decision IS NULL THEN NULL ELSE jsonb_build_object(
             'item_id', i.id, 'expert_user_id', prm.uid, 'decision', md.decision, 'version', md.version, 'created_at', md.created_at,
             'proposed_value', md.proposed_value, 'rationale', md.rationale, 'source_note', md.source_note) END AS mine
      FROM prm
      JOIN public.vk_validation_items i ON i.batch_id = p_batch_id AND prm.ok
      LEFT JOIN public.vkmm_sub_dimensions sd ON sd.code = i.sub_dimension_code
      LEFT JOIN LATERAL (
        SELECT d.decision, d.version, d.created_at, d.proposed_value, d.rationale, d.source_note
          FROM public.vk_validation_decisions d
         WHERE d.item_id = i.id AND d.expert_user_id = prm.uid
         ORDER BY d.version DESC LIMIT 1) md ON true
     WHERE (coalesce(p_status, 'all') = 'all' OR public.vk__validation_state(md.decision) = p_status)
       AND (coalesce(p_unc, 'all') = 'all' OR (p_unc = 'none' AND i.uncertainty IS NULL) OR i.uncertainty = p_unc)
       AND (p_family IS NULL OR i.job_family_slug = p_family)
       AND (p_sub IS NULL OR coalesce(i.sub_dimension_code, i.skill_code) = p_sub)
       AND (p_dimension IS NULL OR coalesce(sd.dimension_code, '') = p_dimension)
       AND (p_source IS NULL OR coalesce(i.source_id, '__nincs') = p_source)
       AND (prm.q IS NULL OR strpos(public.vk__fold(concat_ws(' ', i.item_key, i.job_family_slug, i.sub_dimension_code, i.skill_code,
                                    sd.name_user_hu, i.source_id, i.source_element, i.transformation, i.notes)), prm.q) > 0)
  ),
  tot AS (SELECT count(*) AS n FROM hits),
  -- túl nagy oldalszám → az utolsó oldal (a korábbi paginate() viselkedése)
  pg AS (SELECT CASE WHEN tot.n = 0 THEN 0 WHEN prm.off >= tot.n THEN ((tot.n - 1) / prm.lim) * prm.lim ELSE prm.off END AS off, prm.lim
           FROM tot, prm)
  SELECT jsonb_build_object('total', tot.n, 'offset', pg.off, 'limit', pg.lim, 'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
             'id', i.id, 'item_key', i.item_key, 'item_type', i.item_type, 'job_family_slug', i.job_family_slug,
             'sub_dimension_code', i.sub_dimension_code, 'skill_code', i.skill_code, 'proposed_value', i.proposed_value,
             'data_status', i.data_status, 'provenance_kind', i.provenance_kind, 'source_id', i.source_id,
             'source_element', i.source_element, 'source_value', i.source_value, 'transformation', i.transformation,
             'uncertainty', i.uncertainty, 'method_category', i.method_category, 'notes', i.notes, 'row_checksum', i.row_checksum,
             'state', h.state, 'mine', h.mine) ORDER BY h.ord)
      FROM hits h JOIN public.vk_validation_items i ON i.id = h.id
     WHERE h.ord > pg.off AND h.ord <= pg.off + pg.lim), '[]'::jsonb))
  FROM tot, pg
$$;

-- ─── 2) szűrőlisták és saját előrehaladás ───
CREATE OR REPLACE FUNCTION public.vk_validation_facets(p_batch_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'families', coalesce((SELECT jsonb_agg(f ORDER BY f COLLATE "C") FROM (SELECT DISTINCT job_family_slug f FROM public.vk_validation_items WHERE batch_id = p_batch_id) x), '[]'::jsonb),
    'subs',     coalesce((SELECT jsonb_agg(s ORDER BY s COLLATE "C") FROM (SELECT DISTINCT coalesce(sub_dimension_code, skill_code) s FROM public.vk_validation_items WHERE batch_id = p_batch_id) x WHERE s IS NOT NULL), '[]'::jsonb),
    'sources',  coalesce((SELECT jsonb_agg(s ORDER BY s COLLATE "C") FROM (SELECT DISTINCT coalesce(source_id, '__nincs') s FROM public.vk_validation_items WHERE batch_id = p_batch_id) x), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.vk_validation_progress(p_batch_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_object_agg(b.batch_id, b.counts), '{}'::jsonb)
  FROM (
    SELECT s.batch_id, jsonb_build_object('total', count(*),
             'pending', count(*) FILTER (WHERE s.state = 'pending'), 'accepted', count(*) FILTER (WHERE s.state = 'accepted'),
             'modified', count(*) FILTER (WHERE s.state = 'modified'), 'rejected', count(*) FILTER (WHERE s.state = 'rejected'),
             'unknown_kept', count(*) FILTER (WHERE s.state = 'unknown_kept'), 'review', count(*) FILTER (WHERE s.state = 'review')) counts
      FROM (
        SELECT i.batch_id, public.vk__validation_state(md.decision) state
          FROM public.vk_validation_items i
          LEFT JOIN LATERAL (SELECT d.decision FROM public.vk_validation_decisions d
                              WHERE d.item_id = i.id AND d.expert_user_id = auth.uid() ORDER BY d.version DESC LIMIT 1) md ON true
         WHERE i.batch_id = ANY (p_batch_ids)) s
     GROUP BY s.batch_id) b
$$;

REVOKE ALL ON FUNCTION public.vk_validation_search_items(uuid, text, text, text, text, text, text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_validation_search_items(uuid, text, text, text, text, text, text, text, text, integer, integer) TO authenticated;
REVOKE ALL ON FUNCTION public.vk_validation_facets(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_validation_facets(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.vk_validation_progress(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_validation_progress(uuid[]) TO authenticated;

-- ─── 3) tömeges döntés: + TOVABBI_INFO (további vizsgálat) ───
CREATE OR REPLACE FUNCTION public.vk_validation_bulk_decide(p_item_ids uuid[], p_decision text, p_rationale text, p_source_note text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE n int; groups int; missing int; batches int;
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('JOVAHAGY','ELUTASIT','NEM_MEGHATAROZHATO','TOVABBI_INFO') THEN
    RAISE EXCEPTION 'vk_validation: tömegesen csak JOVAHAGY / ELUTASIT / NEM_MEGHATAROZHATO / TOVABBI_INFO adható (MODOSIT soronként)' USING ERRCODE = 'P0001';
  END IF;
  n := coalesce(array_length(p_item_ids, 1), 0);
  IF n < 2 OR n > 200 THEN RAISE EXCEPTION 'vk_validation: tömeges döntés 2–200 tételre' USING ERRCODE = 'P0001'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_item_ids) x) <> n THEN
    RAISE EXCEPTION 'vk_validation: ismétlődő tétel a listában' USING ERRCODE = 'P0001';
  END IF;
  IF p_rationale IS NULL OR length(btrim(p_rationale)) < 3 THEN RAISE EXCEPTION 'vk_validation: tömeges döntéshez indoklás kötelező' USING ERRCODE = 'P0001'; END IF;
  IF p_decision = 'TOVABBI_INFO' AND length(btrim(p_rationale)) < 10 THEN
    RAISE EXCEPTION 'vk_validation: további vizsgálatra jelöléshez legalább 10 karakteres indoklás kötelező (mit kell megvizsgálni)' USING ERRCODE = 'P0001';
  END IF;
  SELECT n - count(*) INTO missing FROM public.vk_validation_items WHERE id = ANY(p_item_ids);
  IF missing <> 0 THEN RAISE EXCEPTION 'vk_validation: ismeretlen vagy nem látható tétel a listában' USING ERRCODE = 'P0001'; END IF;
  IF p_decision = 'TOVABBI_INFO' THEN
    SELECT count(DISTINCT batch_id) INTO batches FROM public.vk_validation_items WHERE id = ANY(p_item_ids);
    IF batches <> 1 THEN RAISE EXCEPTION 'vk_validation: a tételek csak egy csomagból származhatnak' USING ERRCODE = 'P0001'; END IF;
  ELSE
    SELECT count(DISTINCT (batch_id, item_type, coalesce(sub_dimension_code, skill_code), coalesce(source_element, '∅'), coalesce(transformation, '∅'), data_status))
      INTO groups FROM public.vk_validation_items WHERE id = ANY(p_item_ids);
    IF groups <> 1 THEN
      RAISE EXCEPTION 'vk_validation: a tételek nem homogének (azonos csomag, aldimenzió, forráselem, transzformáció és adatállapot szükséges)' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  INSERT INTO public.vk_validation_decisions (item_id, expert_user_id, decision, rationale, source_note, via_bulk)
  SELECT id, auth.uid(), p_decision, btrim(p_rationale), p_source_note, true FROM public.vk_validation_items WHERE id = ANY(p_item_ids);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.vk_validation_bulk_decide(uuid[], text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_validation_bulk_decide(uuid[], text, text, text) TO authenticated;



-- >>>>> supabase/migrations/20261230000200_vedett_karrier_truncate_hardening.sql
-- Védett Karrier – F21 keményítés: TRUNCATE-jog visszavonása a Karrier tábláin (anon, authenticated).
-- ADDITÍV, IDEMPOTENS. Csak jogot VESZ EL, amelyet a Supabase alapértelmezett jogosztása adott; a PostgREST
-- TRUNCATE-et nem tesz elérhetővé, az alkalmazás nem használja – a változás védelmi mélységet ad (pl. egy jövőbeli
-- SECURITY INVOKER függvény vagy közvetlen DB-kapcsolat ellen). Közös platformtáblát (pl. profiles) NEM érint.
-- A visszafelé-kompatibilitást a 0a57e17 production kód tesztjei ezen a sémán igazolják.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'career_interests','career_profile_dimensions','career_profiles','industries','job_families','job_family_env_profile',
    'job_family_skills','job_role_env_values','skills','user_skills','work_preference_documents','vkmm_dimensions','vkmm_sub_dimensions'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE TRUNCATE ON public.%I FROM anon, authenticated', t);
    END IF;
  END LOOP;
  -- minden vk_ előtagú Karrier-tábla (a jövőben hozzáadottakat a migrációjuk REVOKE ALL-lal kezeli)
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND c.relname LIKE 'vk\_%' LOOP
    EXECUTE format('REVOKE TRUNCATE ON public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;

-- higiénia: a tömeges döntés (SECURITY INVOKER) keresési útvonala is pg_temp-pel zárul, mint a többi Karrier-függvényé
DO $$ BEGIN
  IF to_regprocedure('public.vk_validation_bulk_decide(uuid[], text, text, text)') IS NOT NULL THEN
    ALTER FUNCTION public.vk_validation_bulk_decide(uuid[], text, text, text) SET search_path = public, pg_temp;
  END IF;
END $$;


-- >>>>> supabase/migrations/20261231000000_vedett_karrier_launch_mode.sql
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



-- >>>>> supabase/migrations/20261231000010_vedett_karrier_w1_security_hardening.sql
-- =============================================================================
-- F41 – Védett Karrier biztonsági keményítés a W1 RLS-audit alapján (ADDITÍV, IDEMPOTENS; csak jogot vesz el,
-- illetve keresési útvonalat zár; adatot és üzleti logikát nem módosít).
-- Bizonyíték: scripts/vk-test-env/w1-rls-audit.mjs (előtte P1 = 6, utána P1 = 0), docs/vedett-karrier/launch/SECURITY_EVIDENCE.md
--
--  1. SECURITY DEFINER függvények search_path-e 'public, pg_temp' (eddig 'public': a pg_temp implicit ELŐRE kerül,
--     így egy ideiglenes tábla elfedhetné a sémabeli táblát): vk_is_validation_expert, vk_validation_decision_guard,
--     vk_validation_decision_log.
--  2. TRUNCATE / REFERENCES / TRIGGER visszavonása anon/authenticated-től a Karrier NÉZETEIN is (a 20261230000200
--     csak a táblákat fedte): vk_public_job_role_env_values, vk_validation_current_decisions, és minden vk_ nézet.
--  3. anon írási jog (INSERT/UPDATE/DELETE) visszavonása a Karrier tábláin: az alkalmazás anonként sosem ír, a
--     meglévő policyk anonnál teljesíthetetlenek (auth.uid() / service_role) – a visszavonás védelmi mélység.
--     A REFERENCES/TRIGGER jogok anon/authenticated-től is visszavonva (PostgREST nem használja).
-- Közös platformtáblát (profiles stb.) és más modult NEM érint.
-- =============================================================================
DO $$
DECLARE f text; t record;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.vk_is_validation_expert()', 'public.vk_validation_decision_guard()', 'public.vk_validation_decision_log()'] LOOP
    IF to_regprocedure(f) IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', f);
    END IF;
  END LOOP;

  FOR t IN SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
              AND (c.relname ~ '^(vk_|vkmm_)' OR c.relname IN ('career_profiles', 'career_profile_dimensions', 'career_interests', 'user_skills',
                   'work_preference_documents', 'job_role_env_values', 'job_families', 'job_family_env_profile', 'job_family_skills', 'skills', 'industries')) LOOP
    EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.%I FROM anon, authenticated', t.relname);
    IF t.relkind IN ('r', 'p', 'v') THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.%I FROM anon', t.relname);
    END IF;
  END LOOP;
END $$;


-- >>>>> supabase/migrations/20261231000200_vedett_karrier_w3_share_token_hash.sql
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



-- >>>>> supabase/migrations/20261231000210_vedett_karrier_w3_opportunity_reports.sql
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



-- >>>>> supabase/migrations/20261231000300_vedett_karrier_w4_moderation_review.sql
-- Védett Karrier – W4 / F35: munkáltatói közzétételi folyamat – moderációs visszaküldés, újrabeküldés, előzmények.
-- ADDITÍV, IDEMPOTENS. Függ: 20261229000400_vedett_karrier_admin_pilot.sql (vk_admin_moderation_holds, vk_admin_audit, is_admin),
-- 20261212000000_vedett_karrier_vk_employers.sql (vk_employers, vk_opportunities.vk_employer_id).
--
-- A meglévő utólagos moderációs modell (F20: admin zárolás indoklással → a nyilvános elem piszkozatba kerül, a zárolás alatt
-- nem tehető közzé) nem változik. Új elemek:
--   • vk_opportunities.first_published_at – a „piszkozat” és a „szüneteltetett” (korábban már közzétett) állapot megkülönböztetése;
--     csak trigger írja, a kliens nem állíthatja (az első közzétételkor rögzül, utána változatlan).
--   • vk_moderation_review_requests – a munkáltató a visszaküldött (zárolt) elemét javítás után újra moderációra küldi
--     („moderációra vár”). Csak SECURITY DEFINER függvény írja (tulajdonos + jóváhagyott munkáltató + létező zárolás).
--   • vk_moderation_events – a munkáltató és az admin által látható moderációs előzmény (zárolás, újrabeküldés, visszaküldés,
--     feloldás); az admin személye NEM kerül bele (csak a szerep). Csak trigger/függvény írja (append-only).
--   • vk_admin_moderation_return – admin: visszaküldés javításra új indoklással (a függő újrabeküldés lezárul).
--   • vk_admin_opportunity_review_page – szerveroldali szűrés + lapozás (legfeljebb 100 sor/oldal) a mobil adminnézethez.
-- Nem módosul: Védett Család, Védett Útvonal, Tenyésztojás, Védett Helyek; a vk_settings kapuk; a közös profiles tábla.

-- ─── 1. első közzététel időpontja ──────────────────────────────────────────────
ALTER TABLE public.vk_opportunities ADD COLUMN IF NOT EXISTS first_published_at timestamptz;

CREATE OR REPLACE FUNCTION public.vk_opportunity_first_published()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.first_published_at IS NOT NULL THEN
    NEW.first_published_at := OLD.first_published_at;          -- egyszer rögzül, utána nem írható
  ELSIF NEW.status = 'active' THEN
    NEW.first_published_at := coalesce(CASE WHEN TG_OP = 'UPDATE' THEN OLD.first_published_at END, now());
  ELSE
    NEW.first_published_at := NULL;                              -- kliens nem állíthat be hamis közzétételi időt
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.vk_opportunity_first_published() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_vk_opportunities_first_published ON public.vk_opportunities;
CREATE TRIGGER trg_vk_opportunities_first_published BEFORE INSERT OR UPDATE ON public.vk_opportunities
  FOR EACH ROW EXECUTE FUNCTION public.vk_opportunity_first_published();

-- visszamenőleg: a jelenleg aktív lehetőség biztosan közzétett (a korábbi, nem aktív sorokról nem tudjuk – ismeretlen marad: NULL)
UPDATE public.vk_opportunities SET first_published_at = coalesce(updated_at, created_at, now())
 WHERE status = 'active' AND first_published_at IS NULL;

-- ─── 2. újrabeküldési kérelmek ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.vk_moderation_review_requests (
  target_kind  text        NOT NULL CHECK (target_kind IN ('job_role', 'opportunity')),
  target_id    uuid        NOT NULL,
  note         text        CHECK (note IS NULL OR length(note) <= 500),
  requested_by uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (target_kind, target_id)
);
ALTER TABLE public.vk_moderation_review_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_moderation_review_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vk_moderation_review_requests TO authenticated;
DROP POLICY IF EXISTS vk_mod_review_admin_read ON public.vk_moderation_review_requests;
CREATE POLICY vk_mod_review_admin_read ON public.vk_moderation_review_requests FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS vk_mod_review_owner_read ON public.vk_moderation_review_requests;
CREATE POLICY vk_mod_review_owner_read ON public.vk_moderation_review_requests FOR SELECT TO authenticated USING (
  (target_kind = 'job_role' AND target_id IN (SELECT jr.id FROM public.vk_job_roles jr JOIN public.vk_employers e ON e.id = jr.vk_employer_id WHERE e.owner_user_id = (SELECT auth.uid())))
  OR (target_kind = 'opportunity' AND target_id IN (SELECT o.id FROM public.vk_opportunities o JOIN public.vk_employers e ON e.id = o.vk_employer_id WHERE e.owner_user_id = (SELECT auth.uid()))));

-- ─── 3. moderációs előzmények (append-only) ────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.vk_moderation_events (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  target_kind text        NOT NULL CHECK (target_kind IN ('job_role', 'opportunity')),
  target_id   uuid        NOT NULL,
  event       text        NOT NULL CHECK (event IN ('hold', 'review_requested', 'returned', 'released')),
  actor_role  text        NOT NULL CHECK (actor_role IN ('admin', 'employer', 'system')),
  reason      text        CHECK (reason IS NULL OR length(reason) <= 1000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vk_moderation_events_target_idx ON public.vk_moderation_events (target_kind, target_id, created_at DESC);
ALTER TABLE public.vk_moderation_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_moderation_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vk_moderation_events TO authenticated;
DROP POLICY IF EXISTS vk_mod_events_admin_read ON public.vk_moderation_events;
CREATE POLICY vk_mod_events_admin_read ON public.vk_moderation_events FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS vk_mod_events_owner_read ON public.vk_moderation_events;
CREATE POLICY vk_mod_events_owner_read ON public.vk_moderation_events FOR SELECT TO authenticated USING (
  (target_kind = 'job_role' AND target_id IN (SELECT jr.id FROM public.vk_job_roles jr JOIN public.vk_employers e ON e.id = jr.vk_employer_id WHERE e.owner_user_id = (SELECT auth.uid())))
  OR (target_kind = 'opportunity' AND target_id IN (SELECT o.id FROM public.vk_opportunities o JOIN public.vk_employers e ON e.id = o.vk_employer_id WHERE e.owner_user_id = (SELECT auth.uid()))));

CREATE OR REPLACE FUNCTION public.vk_moderation_events_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN RAISE EXCEPTION 'vk_moderation_events: az előzmény append-only' USING ERRCODE = '42501'; END $$;
REVOKE ALL ON FUNCTION public.vk_moderation_events_append_only() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_vk_moderation_events_append_only ON public.vk_moderation_events;
CREATE TRIGGER trg_vk_moderation_events_append_only BEFORE UPDATE ON public.vk_moderation_events
  FOR EACH ROW EXECUTE FUNCTION public.vk_moderation_events_append_only();

-- zárolás → előzmény; feloldás → a függő újrabeküldés is lezárul
CREATE OR REPLACE FUNCTION public.vk_moderation_hold_events()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO vk_moderation_events (target_kind, target_id, event, actor_role, reason) VALUES (NEW.target_kind, NEW.target_id, 'hold', 'admin', NEW.reason);
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.reason IS DISTINCT FROM OLD.reason THEN
      INSERT INTO vk_moderation_events (target_kind, target_id, event, actor_role, reason) VALUES (NEW.target_kind, NEW.target_id, 'returned', 'admin', NEW.reason);
    END IF;
    RETURN NEW;
  END IF;
  DELETE FROM vk_moderation_review_requests WHERE target_kind = OLD.target_kind AND target_id = OLD.target_id;
  INSERT INTO vk_moderation_events (target_kind, target_id, event, actor_role) VALUES (OLD.target_kind, OLD.target_id, 'released', 'admin');
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.vk_moderation_hold_events() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_vk_moderation_hold_events ON public.vk_admin_moderation_holds;
CREATE TRIGGER trg_vk_moderation_hold_events AFTER INSERT OR UPDATE OR DELETE ON public.vk_admin_moderation_holds
  FOR EACH ROW EXECUTE FUNCTION public.vk_moderation_hold_events();

-- törölt munkakör / lehetőség: a hozzá tartozó kérelem és előzmény is törlődik (adattakarékosság, megőrzési futás)
CREATE OR REPLACE FUNCTION public.vk_moderation_target_cleanup()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k text := CASE WHEN TG_TABLE_NAME = 'vk_job_roles' THEN 'job_role' ELSE 'opportunity' END;
BEGIN
  DELETE FROM vk_moderation_review_requests WHERE target_kind = k AND target_id = OLD.id;
  DELETE FROM vk_moderation_events WHERE target_kind = k AND target_id = OLD.id;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.vk_moderation_target_cleanup() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_vk_job_roles_moderation_cleanup ON public.vk_job_roles;
CREATE TRIGGER trg_vk_job_roles_moderation_cleanup AFTER DELETE ON public.vk_job_roles
  FOR EACH ROW EXECUTE FUNCTION public.vk_moderation_target_cleanup();
DROP TRIGGER IF EXISTS trg_vk_opportunities_moderation_cleanup ON public.vk_opportunities;
CREATE TRIGGER trg_vk_opportunities_moderation_cleanup AFTER DELETE ON public.vk_opportunities
  FOR EACH ROW EXECUTE FUNCTION public.vk_moderation_target_cleanup();

-- ─── 4. munkáltató: újrabeküldés moderációra ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.vk_employer_request_moderation_review(p_kind text, p_target uuid, p_note text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE emp uuid; st text; n int; note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'vk_moderation_review: not_authenticated' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('job_role', 'opportunity') THEN RAISE EXCEPTION 'vk_moderation_review: invalid_kind' USING ERRCODE = 'P0001'; END IF;
  IF note IS NOT NULL AND length(note) > 500 THEN RAISE EXCEPTION 'vk_moderation_review: note_too_long' USING ERRCODE = 'P0001'; END IF;
  IF p_kind = 'job_role' THEN
    SELECT jr.vk_employer_id, jr.status INTO emp, st FROM vk_job_roles jr WHERE jr.id = p_target FOR UPDATE;
  ELSE
    SELECT o.vk_employer_id, o.status INTO emp, st FROM vk_opportunities o WHERE o.id = p_target FOR UPDATE;
  END IF;
  -- nem létező és idegen elem ugyanazt a hibát adja (nem szivárogtat létezést)
  IF emp IS NULL OR NOT EXISTS (SELECT 1 FROM vk_employers e WHERE e.id = emp AND e.owner_user_id = auth.uid() AND e.status = 'approved') THEN
    RAISE EXCEPTION 'vk_moderation_review: not_owner' USING ERRCODE = '42501';
  END IF;
  IF st IN ('archived', 'closed') THEN RAISE EXCEPTION 'vk_moderation_review: archived' USING ERRCODE = 'P0001'; END IF;
  IF NOT EXISTS (SELECT 1 FROM vk_admin_moderation_holds h WHERE h.target_kind = p_kind AND h.target_id = p_target) THEN
    RAISE EXCEPTION 'vk_moderation_review: not_held' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO vk_moderation_review_requests (target_kind, target_id, note, requested_by) VALUES (p_kind, p_target, note, auth.uid())
  ON CONFLICT (target_kind, target_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN false; END IF;
  INSERT INTO vk_moderation_events (target_kind, target_id, event, actor_role, reason) VALUES (p_kind, p_target, 'review_requested', 'employer', note);
  PERFORM vk_admin_audit('moderation.review_requested', p_kind, p_target::text, jsonb_build_object('has_note', note IS NOT NULL));
  RETURN true;
END $$;

-- ─── 5. admin: visszaküldés javításra (új indoklás) ────────────────────────────
CREATE OR REPLACE FUNCTION public.vk_admin_moderation_return(p_kind text, p_target uuid, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_moderation: csak admin' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('job_role', 'opportunity') THEN RAISE EXCEPTION 'vk_moderation: ismeretlen elemtípus' USING ERRCODE = 'P0001'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RAISE EXCEPTION 'vk_moderation: legalább 10 karakteres indoklás szükséges' USING ERRCODE = 'P0001'; END IF;
  IF length(btrim(p_reason)) > 1000 THEN RAISE EXCEPTION 'vk_moderation: az indoklás túl hosszú' USING ERRCODE = 'P0001'; END IF;
  UPDATE vk_admin_moderation_holds SET reason = btrim(p_reason), created_by = auth.uid(), created_at = now()
   WHERE target_kind = p_kind AND target_id = p_target;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'vk_moderation: az elem nincs zárolva' USING ERRCODE = 'P0001'; END IF;
  DELETE FROM vk_moderation_review_requests WHERE target_kind = p_kind AND target_id = p_target;
  PERFORM vk_admin_audit('moderation.return', p_kind, p_target::text, jsonb_build_object('reason', btrim(p_reason)));
  RETURN true;
END $$;

-- ─── 6. admin: lapozott, szerveroldalon szűrt lehetőség-moderálási nézet ───────
-- p_filter: 'moderalando' (aktív vagy zárolt – alapértelmezés), 'varakozo' (újrabeküldve, moderációra vár), 'mind'
CREATE OR REPLACE FUNCTION public.vk_admin_opportunity_review_page(p_filter text DEFAULT 'moderalando', p_limit int DEFAULT 25, p_offset int DEFAULT 0)
RETURNS TABLE (id uuid, title text, status text, employer_name text, employer_status text, job_role_status text, description_hu text, requirements_hu text,
  application_method text, valid_from date, valid_until date, created_at timestamptz, updated_at timestamptz, hold_reason text, job_role_held boolean,
  review_requested_at timestamptz, review_note text, total_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_admin: csak admin' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH base AS (
    SELECT o.id, coalesce(o.title_override_hu, jr.title_hu) AS title, o.status, e.organization_name, e.status AS est, jr.status AS jst,
      o.description_hu, o.requirements_hu, o.application_method, o.valid_from, o.valid_until, o.created_at, o.updated_at,
      h.reason AS hold_reason,
      EXISTS (SELECT 1 FROM vk_admin_moderation_holds hj WHERE hj.target_kind = 'job_role' AND hj.target_id = o.job_role_id) AS job_role_held,
      rr.requested_at, rr.note
    FROM vk_opportunities o
    JOIN vk_employers e ON e.id = o.vk_employer_id
    JOIN vk_job_roles jr ON jr.id = o.job_role_id
    LEFT JOIN vk_admin_moderation_holds h ON h.target_kind = 'opportunity' AND h.target_id = o.id
    LEFT JOIN vk_moderation_review_requests rr ON rr.target_kind = 'opportunity' AND rr.target_id = o.id
    WHERE o.legacy_archived_at IS NULL
      AND CASE coalesce(p_filter, 'moderalando')
            WHEN 'mind' THEN true
            WHEN 'varakozo' THEN rr.requested_at IS NOT NULL
            ELSE (o.status = 'active' OR h.reason IS NOT NULL)
          END
  )
  SELECT b.id, b.title, b.status, b.organization_name, b.est, b.jst, b.description_hu, b.requirements_hu, b.application_method, b.valid_from, b.valid_until,
    b.created_at, b.updated_at, b.hold_reason, b.job_role_held, b.requested_at, b.note, count(*) OVER ()
  FROM base b
  ORDER BY (b.requested_at IS NOT NULL) DESC, (b.status = 'active') DESC, b.updated_at DESC, b.id
  LIMIT least(greatest(coalesce(p_limit, 25), 1), 100) OFFSET greatest(coalesce(p_offset, 0), 0);
END $$;

-- ─── 7. jogok ───────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.vk_employer_request_moderation_review(text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vk_admin_moderation_return(text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vk_admin_opportunity_review_page(text, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vk_employer_request_moderation_review(text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.vk_admin_moderation_return(text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.vk_admin_opportunity_review_page(text, int, int) TO authenticated;
REVOKE TRUNCATE ON public.vk_moderation_review_requests FROM anon, authenticated;
REVOKE TRUNCATE ON public.vk_moderation_events FROM anon, authenticated;


-- >>>>> migrációs napló (névvel)
INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES
  ('20261223000000', 'vedett_karrier_expert_validation'),
  ('20261223000100', 'vedett_karrier_uncertain_answers'),
  ('20261223000200', 'vedett_karrier_pilot'),
  ('20261229000000', 'vedett_karrier_validation_workspace'),
  ('20261229000200', 'vedett_karrier_preferencialap_v2'),
  ('20261229000300', 'vedett_karrier_discovery_plan_saved'),
  ('20261229000400', 'vedett_karrier_admin_pilot'),
  ('20261229000500', 'vedett_karrier_f21_security_hardening'),
  ('20261230000000', 'vedett_karrier_employer_profile_edit'),
  ('20261230000001', 'vedett_karrier_validation_search_bulk'),
  ('20261230000200', 'vedett_karrier_truncate_hardening'),
  ('20261231000000', 'vedett_karrier_launch_mode'),
  ('20261231000010', 'vedett_karrier_w1_security_hardening'),
  ('20261231000200', 'vedett_karrier_w3_share_token_hash'),
  ('20261231000210', 'vedett_karrier_w3_opportunity_reports'),
  ('20261231000300', 'vedett_karrier_w4_moderation_review');

-- >>>>> beépített utóellenőrzés: bármely eltérés esetén a teljes tranzakció visszagörget
DO $vkpost$
DECLARE v_missing int; v_norls text; v_open int; v_mode text;
BEGIN
  SELECT count(*) INTO v_missing FROM unnest(ARRAY['20261223000000','20261223000100','20261223000200','20261229000000','20261229000200','20261229000300','20261229000400','20261229000500','20261230000000','20261230000001','20261230000200','20261231000000','20261231000010','20261231000200','20261231000210','20261231000300']) x(v)
   WHERE NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations m WHERE m.version = x.v AND coalesce(m.name, '') <> '');
  IF v_missing > 0 THEN RAISE EXCEPTION 'postcheck: % delta-verzió hiányzik a naplóból', v_missing; END IF;
  SELECT string_agg(c.relname, ',') INTO v_norls FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'vk\_%' AND NOT c.relrowsecurity;
  IF v_norls IS NOT NULL THEN RAISE EXCEPTION 'postcheck: RLS nélküli vk_ tábla: %', v_norls; END IF;
  SELECT count(*) INTO v_open FROM public.vk_settings WHERE enabled;
  IF v_open > 0 THEN RAISE EXCEPTION 'postcheck: % funkciókapcsoló nyitva', v_open; END IF;
  IF to_regprocedure('public.vk_launch_mode()') IS NOT NULL THEN
    EXECUTE 'SELECT public.vk_launch_mode()' INTO v_mode;
    IF v_mode IS DISTINCT FROM 'CLOSED' THEN RAISE EXCEPTION 'postcheck: az üzemmód nem CLOSED (%)', v_mode; END IF;
  END IF;
END $vkpost$;
COMMIT;

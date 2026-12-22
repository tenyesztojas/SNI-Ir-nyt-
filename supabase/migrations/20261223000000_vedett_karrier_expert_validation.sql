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

BEGIN;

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

COMMIT;

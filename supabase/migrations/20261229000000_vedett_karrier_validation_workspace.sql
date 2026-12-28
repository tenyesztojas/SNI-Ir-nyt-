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

BEGIN;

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

COMMIT;

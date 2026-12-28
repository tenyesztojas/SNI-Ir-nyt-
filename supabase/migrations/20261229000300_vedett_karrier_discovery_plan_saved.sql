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
BEGIN;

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

COMMIT;

-- =============================================================================
-- Védett Karrier – F11 bizonytalan válaszok (ADDITÍV). A meglévő adatok jelentése nem változik.
--  • career_profile_dimensions.unknown_reason: NULL = a korábbi jelentés („Nem tudom / még nincs tapasztalatom”);
--    'dont_know' | 'depends' | 'prefer_not' csak is_unknown = true mellett adható. A kompatibilitási motor továbbra is
--    is_unknown alapján dönt → „nincs megadott igény” (soha nem negatív, nem nulla, nem hozzájárulás).
--  • vk_job_role_env_unknowns: a munkáltató jelezheti, hogy egy körülményt nem tud megadni ('dont_know') vagy az
--    helyzettől függ ('varies'). A job_role_env_values „pontosan egy érték” szabálya változatlan; ilyen aldimenzióhoz
--    nincs értéksor, így a motor „erről nincs adat” (semleges) eredményt ad.
-- =============================================================================
BEGIN;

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

COMMIT;

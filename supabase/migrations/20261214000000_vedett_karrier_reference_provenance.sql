-- ============================================================================
-- F3/F4 – Referenciaadatok forráskövetése (csak bővítő, visszafelé kompatibilis)
-- Importszerződés: docs/vedett-karrier/f3/REFERENCE_IMPORT_CONTRACT.md, reference-import.schema.json
-- Nem töröl és nem módosít meglévő adatot; a meglévő RLS (publikus olvasás, service_role írás) változatlan.
-- ============================================================================
ALTER TABLE public.skills ADD COLUMN IF NOT EXISTS description_hu text;

ALTER TABLE public.job_family_skills
  ADD COLUMN IF NOT EXISTS provenance        jsonb,
  ADD COLUMN IF NOT EXISTS validation_status text NOT NULL DEFAULT 'unvalidated',
  ADD COLUMN IF NOT EXISTS dataset_id        text,
  ADD COLUMN IF NOT EXISTS dataset_version   text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_family_skills_validation_status_check') THEN
    ALTER TABLE public.job_family_skills ADD CONSTRAINT job_family_skills_validation_status_check
      CHECK (validation_status IN ('unvalidated', 'internally_reviewed', 'expert_validated', 'rejected'));
  END IF;
END $$;

-- A környezeti profil forrásadatai entry-szinten a profile_entries jsonb-ben vannak; itt csak a készlet.
ALTER TABLE public.job_family_env_profile
  ADD COLUMN IF NOT EXISTS dataset_id      text,
  ADD COLUMN IF NOT EXISTS dataset_version text;

-- Importnapló (ki, mit, melyik fájlból) – csak service_role éri el.
CREATE TABLE IF NOT EXISTS public.vk_reference_import_log (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id      text        NOT NULL,
  dataset_version text        NOT NULL,
  file_sha256     text        NOT NULL,
  methodology_ref text,
  sources         jsonb       NOT NULL,
  counts          jsonb       NOT NULL,
  imported_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dataset_id, dataset_version, file_sha256)
);
ALTER TABLE public.vk_reference_import_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.vk_reference_import_log FROM PUBLIC, anon, authenticated;

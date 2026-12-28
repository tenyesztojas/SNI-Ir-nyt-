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

BEGIN;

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

COMMIT;

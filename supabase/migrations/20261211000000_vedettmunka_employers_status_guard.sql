-- ============================================================================
-- BIZTONSÁGI JAVÍTÁS – régi VédettMunka `employers` önjóváhagyás
-- Dátum: 2026-12-11
--
-- Hiba (20260829_vedettmunka.sql): az "employers: saját létrehozás" INSERT és az
-- "employers: saját frissítés" UPDATE policy csak a tulajdonost ellenőrzi
-- (auth.uid() = user_id), oszlopkorlát nélkül. Így egy munkáltató közvetlen
-- PostgREST-hívással `status = 'approved'` értékkel regisztrálhat, vagy a saját
-- státuszát `approved`-ra állíthatja, és az admin_note mezőt is írhatja.
--
-- Javítás (minimális, izolált; csak biztonsági cél):
--   • BEFORE INSERT/UPDATE trigger: nem-adminisztrátor felhasználó (anon/authenticated
--     szerepkör, profiles.role <> 'admin') nem hozhat létre nem-`pending_review`
--     státuszú rekordot, és nem módosíthatja a `status` és `admin_note` mezőt.
--   • A service_role (szerveroldali admin művelet) és a migrációk működése változatlan.
--   • Üzleti funkció, policy, oszlop, adat nem változik; nincs adatmódosítás.
--
-- Független az F1 (vk_employers) migrációktól; önállóan telepíthető.
-- Visszaállítás: DROP TRIGGER trg_vm_employers_status_guard ON public.employers;
--                DROP FUNCTION public.vm_employers_status_guard();
-- ============================================================================

CREATE OR REPLACE FUNCTION public.vm_employers_status_guard()
RETURNS trigger
LANGUAGE plpgsql
-- SECURITY INVOKER szándékosan: a current_user a hívó tényleges szerepköre.
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_admin boolean := false;
BEGIN
  -- Csak a PostgREST-felhasználói szerepkörök korlátozottak; a service_role és a
  -- migrációt futtató szerepkörök (postgres) érintetlenek.
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.role = 'admin'
  ) INTO v_is_admin;
  IF v_is_admin THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'pending_review' OR NEW.admin_note IS NOT NULL THEN
      RAISE EXCEPTION 'employers: new employer must start as pending_review without admin_note'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.admin_note IS DISTINCT FROM OLD.admin_note THEN
    RAISE EXCEPTION 'employers: status and admin_note can only be changed by an administrator'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.vm_employers_status_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vm_employers_status_guard ON public.employers;
CREATE TRIGGER trg_vm_employers_status_guard
  BEFORE INSERT OR UPDATE ON public.employers
  FOR EACH ROW EXECUTE FUNCTION public.vm_employers_status_guard();

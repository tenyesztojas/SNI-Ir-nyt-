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

BEGIN;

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

COMMIT;

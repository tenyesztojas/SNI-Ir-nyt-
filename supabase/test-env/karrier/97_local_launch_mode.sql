-- CSAK HELYI / IZOLÁLT TESZTKÖRNYEZET (F39): a központi üzemmód-kapu nyitása a tesztstacken, hogy a meglévő
-- vk_settings-kapcsolók (95_local_feature_flags.sql) változatlanul érvényesüljenek (a mód csak szűkít).
-- Függőség: supabase/migrations/20261231000000_vedett_karrier_launch_mode.sql UTÁN fut. Productionben TILOS.
UPDATE public.vk_launch_mode_state
   SET mode = 'PUBLIC_LAUNCH', reason = 'helyi tesztkörnyezet (97_local_launch_mode.sql)', updated_by = NULL,
       updated_by_label = 'migration', updated_at = now()
 WHERE id AND mode = 'CLOSED';

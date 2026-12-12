-- CSAK HELYI / IZOLÁLT TESZTKÖRNYEZET: a Karrier személyes funkcióinak és a munkáltatói regisztrációnak
-- adatbázis-szintű kapcsolói. Productionben TILOS futtatni (ott a kapcsolók a jogi jóváhagyásig zárva maradnak).
INSERT INTO public.vk_settings (key, enabled) VALUES ('personal_features_enabled', true), ('employer_registration_enabled', true)
ON CONFLICT (key) DO UPDATE SET enabled = excluded.enabled, updated_at = now();

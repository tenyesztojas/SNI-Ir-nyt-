# Halasztott migrációk

Az itt lévő SQL-fájlokat a Supabase CLI **nem** alkalmazza: a `supabase db push` / `migration up` csak a
`supabase/migrations/` mappát olvassa. Ezek a fájlok szándékosan nincsenek telepítve.

| Fájl | Állapot | Ok |
|---|---|---|
| `20260922_vedett_karrier_easy_language_job_families.sql` | változatlan, nem alkalmazott (élesben sem) | 25 `job_families` szövegfrissítés; tulajdonosi átnézésre vár (lásd `docs/vedett-karrier/PROVENANCE.md` 6.3). Ugyanez a halasztás a `c936349` commitban is megtörtént. |

Alkalmazás csak külön döntéssel: új, egyedi verziójú fájlként a `supabase/migrations/` mappába, előbb a tesztkörnyezetben.

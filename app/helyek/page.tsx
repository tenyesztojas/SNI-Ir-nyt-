export const dynamic = "force-dynamic";

import ViewToggle from "@/components/ViewToggle";
import PlaceCard from "@/components/PlaceCard";
import PlacesSearchForm from "@/components/PlacesSearchForm";
import NearbyPlacesPanel from "@/components/NearbyPlacesPanel";
import { getCategories, getApprovedPlaces, citiesFromPlaces, countriesFromPlaces, getCurrentUserAndProfile } from "@/lib/data";

function normalize(s: string) {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export default async function HelyekPage(
  props: {
    searchParams: Promise<{ q?: string; kategoria?: string; telepules?: string; orszag?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const q = searchParams.q?.trim() ?? "";
  const kategoria = searchParams.kategoria ?? "";
  const telepules = searchParams.telepules ?? "";
  const orszag = searchParams.orszag ?? "";

  const [categories, places, { user }] = await Promise.all([
    getCategories(),
    getApprovedPlaces(),
    getCurrentUserAndProfile(),
  ]);

  const cities = citiesFromPlaces(places);
  const countries = countriesFromPlaces(places);
  const categoryBySlug = new Map(categories.map((c) => [c.slug, c]));

  const filtered = places.filter((p) => {
    const matchesQ =
      q === "" ||
      normalize(p.name).includes(normalize(q)) ||
      normalize(p.city).includes(normalize(q));
    const matchesCategory = kategoria === "" || p.category === kategoria;
    const matchesCity =
      telepules === "" ||
      (telepules === "Budapest" ? p.city.startsWith("Budapest") : p.city === telepules);
    const matchesOrszag = orszag === "" || (p.country ?? "Magyarország") === orszag;
    return matchesQ && matchesCategory && matchesCity && matchesOrszag;
  });

  const isFiltered = q !== "" || kategoria !== "" || telepules !== "" || orszag !== "";

  return (
    <div>
      <div className="border-b border-gray-200 bg-white shadow-sm">
        <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h1 className="text-2xl font-bold text-gray-900">Helyek keresése</h1>
            {user && (
              <NearbyPlacesPanel places={places} categories={categories} />
            )}
          </div>
          <PlacesSearchForm
            categories={categories}
            cities={cities}
            countries={countries}
            defaultQ={q}
            defaultKategoria={kategoria}
            defaultTelepules={telepules}
            defaultOrszag={orszag}
          />
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <div className="mb-5 flex items-center justify-between">
          <p className="text-sm text-gray-500">
            <strong className="font-semibold text-gray-900">{filtered.length} hely</strong> található
            {isFiltered && " a szűrési feltételeknek megfelelően"}
          </p>
          {isFiltered && (
            <form action="/helyek" method="get" className="contents">
              <button type="submit" className="text-sm font-semibold text-sni-brand-blue hover:text-sni-brand-teal">
                Szűrők törlése ×
              </button>
            </form>
          )}
        </div>

        <ViewToggle
          places={filtered}
          categories={categories}
          listView={
            filtered.length > 0 ? (
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {filtered.map((p) => (
                  <PlaceCard key={p.id} place={p} category={categoryBySlug.get(p.category)} />
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-gray-100 bg-white p-12 text-center shadow-soft">
                <p className="text-4xl">🔍</p>
                <p className="mt-3 font-semibold text-gray-700">Nincs a szűrésnek megfelelő hely</p>
                <p className="mt-1 text-sm text-gray-500">Próbálj más keresőszót vagy kategóriát</p>
                <form action="/helyek" method="get" className="contents">
                  <button type="submit" className="mt-4 inline-flex items-center rounded-full bg-sni-brand-teal px-5 py-2 text-sm font-bold text-white hover:bg-sni-brand-blue">
                    Összes hely
                  </button>
                </form>
              </div>
            )
          }
        />
      </div>
    </div>
  );
}

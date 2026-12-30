/**
 * Védett Karrier – W4/F36: munkáltatói súgószövegek a munkakör-varázsló minden kérdéséhez.
 *
 * Minden aktív VKMM-aldimenzióhoz: rövid, közérthető magyarázat (mit kérdezünk és miért), egy konkrét példa,
 * valamint hogy szakmailag melyik „ha nem tudja megadni” válasz indokolt:
 *   • dont_know („Nem tudjuk”)    – a munkáltató jelenleg nem rendelkezik az információval;
 *   • varies  („Helyzettől függ”) – az érték valóban változik (műszak, szezon, ügyfél, helyszín szerint).
 * Mindkét gomb minden kérdésnél megjelenik (az F11 óta érvényes felületi szerződés, a korábbi jelölések visszavonhatók
 * maradnak). Ahol a válaszlehetőségek között már van „ingadozó / váltakozó / vegyes” érték (unknown = ['dont_know']),
 * ott a „Helyzettől függ” mellé egy tipp kerül, hogy a pontosabb, beépített választ érdemes jelölni.
 *
 * Tárolás: a „Nem tudjuk” / „Helyzettől függ” a vk_job_role_env_unknowns táblába kerül, a környezeti értéket TÖRLI –
 * soha nem lesz belőle nulla, „nincs”, „nem” vagy negatív érték. A kompatibilitási motor felé az aldimenzió
 * ISMERETLEN (nincs környezeti adat → UNKNOWN_CONDITION, „érdemes rákérdezni”), nem terhelési pont.
 *
 * Clean-room: saját, új szöveg; régi VédettMunka tartalom nem került felhasználásra (CLEAN_ROOM_BOUNDARY.md).
 * Nem tartalmaz minősítést (alkalmas / barát / pontszám), diagnózist vagy emberekre vonatkozó rangsort.
 */

export type EmployerUnknownOption = 'dont_know' | 'varies'

export interface EmployerQuestionHelp {
  /** mit kérdezünk és miért fontos – 1–2 mondat, közérthetően */
  explain: string
  /** egy konkrét, hétköznapi példa */
  example: string
  /** a felkínált „ha nem tudja megadni” válaszok (a sorrend a megjelenítés sorrendje) */
  unknown: readonly EmployerUnknownOption[]
}

const BOTH = ['dont_know', 'varies'] as const
const DK = ['dont_know'] as const

export const EMPLOYER_QUESTION_HELP: Readonly<Record<string, EmployerQuestionHelp>> = {
  // ── Érzékszervi környezet ────────────────────────────────────────────────
  env_noise: {
    explain: 'A munkanap nagyobb részére jellemző hangerőt kérdezzük, nem a ritka kivételeket. Sokaknak ez az egyik legfontosabb tényező.',
    example: 'Egy raktárban, ahol targonca jár és szól a rádió, a „Gyakran zajos” a jellemző; egy könyvelőirodában inkább a „Többnyire csendes”.',
    unknown: BOTH,
  },
  env_light: {
    explain: 'Milyen erős és milyen jellegű fény van ott, ahol a munkát végzik. Az erős vagy villódzó fény egyeseknek megterhelő.',
    example: 'Ablakos iroda meleg fényű lámpákkal: „Természetes vagy meleg mesterséges fény”. Csarnok erős fénycsövekkel: „Erős, intenzív megvilágítás”.',
    unknown: BOTH,
  },
  env_visual_busyness: {
    explain: 'Mennyi mozgás, villogó kijelző, színes felület van a munkavégző látóterében.',
    example: 'Egy pult, ahol folyamatosan jönnek-mennek az emberek és képernyők villognak, „Élénk, sok mozgás”; egy zárt műhelysarok „Nyugodt”.',
    unknown: BOTH,
  },
  env_crowding: {
    explain: 'Hány ember van egyszerre a munkatérben, és mennyire közel dolgoznak egymáshoz egy átlagos napon.',
    example: 'Egy 40 fős egyterű iroda szorosan egymás mellett álló asztalokkal: „Sűrűn lakott munkaterület”.',
    unknown: BOTH,
  },
  env_temperature: {
    explain: 'A munkaterület szokásos hőmérséklete. Ha évszaktól vagy helyiségtől függően erősen változik, válaszd az „Ingadozó” lehetőséget.',
    example: 'Hűtött élelmiszer-raktár: „Hűvös”. Klimatizált iroda: „Kényelmes”.',
    unknown: DK, // az „Ingadozó” válasz már lefedi a helyzetfüggést
  },
  env_space_type: {
    explain: 'Milyen jellegű térben dolgozik a munkatárs a munkaidő nagy részében.',
    example: 'Ha a hét egyik felében irodában, a másikban ügyfeleknél dolgozik: „Váltakozó helyszín”.',
    unknown: DK, // a „Váltakozó helyszín” válasz már lefedi a helyzetfüggést
  },
  // ── Kommunikáció ─────────────────────────────────────────────────────────
  comm_phone: {
    explain: 'Mennyire része a munkának a telefonálás (hívások fogadása és indítása).',
    example: 'Ügyfélszolgálaton, ahol a nap nagy része hívásokból áll: „A munkakör nagy részét telefonon végzik”.',
    unknown: BOTH,
  },
  comm_verbal_direct: {
    explain: 'Mennyit kell szemtől szemben, szóban egyeztetni kollégákkal vagy másokkal.',
    example: 'Ha a műszak elején van egy rövid szóbeli eligazítás, utána önálló munka: „Ritkán szükséges”.',
    unknown: BOTH,
  },
  comm_written: {
    explain: 'Mekkora részben zajlik a kommunikáció írásban (e-mail, üzenet, jegykezelő, írott utasítás).',
    example: 'Ha a feladatok és visszajelzések szinte mind üzenetben érkeznek: „Döntően írásos”.',
    unknown: BOTH,
  },
  comm_meetings: {
    explain: 'Milyen gyakran van olyan értekezlet, amelyen a részvétel kötelező.',
    example: 'Minden hétfő reggel 30 perces csapatmegbeszélés: „Heti rendszerességű”.',
    unknown: BOTH,
  },
  comm_customer: {
    explain: 'Mennyit kell közvetlenül ügyfelekkel, vásárlókkal, partnerekkel beszélni vagy foglalkozni.',
    example: 'Háttérirodai adatrögzítés: „Nincs közvetlen ügyfélkontaktus”. Bolti pénztár: „Az ügyfélkontaktus a munkaidő nagy részét kitölti”.',
    unknown: BOTH,
  },
  comm_unexpected: {
    explain: 'Milyen gyakran kell előre nem jelzett hívásra, kérdésre, megkeresésre azonnal reagálni.',
    example: 'Ha a vezető naponta többször odamegy egy sürgős kérdéssel: „Naponta több alkalommal”.',
    unknown: BOTH,
  },
  // ── Társas környezet ─────────────────────────────────────────────────────
  social_team_size: {
    explain: 'Hány emberrel dolgozik együtt a munkatárs közvetlenül, nap mint nap.',
    example: 'Egy négyfős karbantartó csoport tagja: „Kiscsapat (2–5 fő)”.',
    unknown: BOTH,
  },
  social_collaboration: {
    explain: 'Mennyire kell másokkal közösen, összehangoltan dolgozni ugyanazon a feladaton.',
    example: 'Ha mindenki a saját feladatán dolgozik, és csak néha kérnek egymástól segítséget: „Főleg önállóan, alkalmi együttműködéssel”.',
    unknown: BOTH,
  },
  social_solo_work: {
    explain: 'A munkaidő mekkora részében dolgozik a munkatárs egyedül, mások közvetlen jelenléte vagy bevonása nélkül.',
    example: 'Raktári komissiózás saját lista alapján: „Főleg önálló munkavégzés”.',
    unknown: BOTH,
  },
  social_public_contact: {
    explain: 'Mennyit találkozik a munkatárs a nagyközönséggel (nem kollégákkal, hanem bárkivel, aki betér).',
    example: 'Recepciós munka egy forgalmas épületben: „Folyamatos”.',
    unknown: BOTH,
  },
  social_manager_contact: {
    explain: 'Milyen gyakran beszél vagy találkozik a munkatárs a közvetlen vezetőjével.',
    example: 'Ha a vezető ugyanabban a teremben dolgozik és bármikor elérhető: „Szinte folyamatosan elérhető vagy jelen van”.',
    unknown: BOTH,
  },
  // ── Feladatstruktúra ─────────────────────────────────────────────────────
  task_instruction_clarity: {
    explain: 'Amikor a munkatárs feladatot kap, mennyire pontosan derül ki, mit, hogyan és mikorra kell elvégezni.',
    example: 'Ha minden feladathoz írott lépéslista tartozik: „Minden feladat egyértelmű instrukcióval érkezik”.',
    unknown: BOTH,
  },
  task_written_instruction: {
    explain: 'Van-e leírás, kézikönyv, ellenőrzőlista, amelyhez a munkatárs bármikor visszanyúlhat.',
    example: 'A gépek mellett kifüggesztett kezelési útmutató és belső wiki: „Általában elérhető”.',
    unknown: DK,
  },
  task_repetition: {
    explain: 'Mennyire hasonlítanak egymásra a napok feladatai.',
    example: 'Futószalag melletti csomagolás: „Erősen ismétlődő”. Rendezvényszervezés: „Naponta változó feladatok”.',
    unknown: BOTH,
  },
  task_complexity: {
    explain: 'Hány lépésből állnak a feladatok, és mennyi mérlegelést igényelnek.',
    example: 'Iratok szkennelése és elnevezése: „Néhány lépéses feladatok”. Hibakeresés összetett rendszerben: „Több lépéses, változatos feladatok”.',
    unknown: BOTH,
  },
  task_priority_clarity: {
    explain: 'Világos-e, melyik feladat a sürgősebb, ha egyszerre több is van.',
    example: 'Ha a jegykezelő rendszer sorrendbe állítja a feladatokat: „A prioritások mindig egyértelműek”.',
    unknown: BOTH,
  },
  task_switching: {
    explain: 'Milyen gyakran kell egyik feladatból a másikba átváltani egy nap alatt.',
    example: 'Ha délelőtt egy feladat van, délután egy másik: „Alkalmilag”.',
    unknown: BOTH,
  },
  task_parallel: {
    explain: 'Hány feladatot kell egyszerre, párhuzamosan észben tartani és haladni velük.',
    example: 'Egy időben három ügyfél ügyén dolgozik, és mindhármat követni kell: „2–3 párhuzamos feladat”.',
    unknown: BOTH,
  },
  task_interruptions: {
    explain: 'Milyen gyakran szakítják meg a munkát (kérdés, hívás, értesítés), és lehet-e hosszabban egy dologra figyelni.',
    example: 'Ha naponta néhányszor odaszólnak, de vannak csendes órák: „Alkalmi megszakítás”.',
    unknown: BOTH,
  },
  task_unexpected: {
    explain: 'Milyen gyakran kerül elő olyan feladat, amire nem lehetett előre készülni.',
    example: 'Karbantartásnál a váratlan meghibásodások hetente többször: „Heti több alkalom”.',
    unknown: BOTH,
  },
  // ── Időbeosztás ──────────────────────────────────────────────────────────
  time_schedule_type: {
    explain: 'Milyen munkarendben dolgozik a munkatárs.',
    example: 'Hétfőtől péntekig 8 és 16 óra között: „Rögzített munkarend”. Délelőttös–délutános váltás: „Műszakos”.',
    unknown: DK, // a „Rendszertelen” válasz lefedi a helyzetfüggést
  },
  time_schedule_variability: {
    explain: 'Milyen gyakran és mennyire rövid határidővel változik a beosztás.',
    example: 'Ha a beosztás egy hónapra előre kész és ritkán módosul: „Alapvetően stabil, ritkán változik”.',
    unknown: BOTH,
  },
  time_deadline_pressure: {
    explain: 'Mennyire szorosak a határidők, és milyen gyakran kell sietni a munkával.',
    example: 'Havi zárás előtti néhány napos hajrá, egyébként nyugodt tempó: „Alkalmi határidők”.',
    unknown: BOTH,
  },
  time_break_predictability: {
    explain: 'Előre tudható-e, mikor lehet szünetet tartani.',
    example: 'Rögzített ebédszünet 12:00 és 12:30 között: „Szünetek rögzített, tervezett időpontban”.',
    unknown: BOTH,
  },
  time_overtime: {
    explain: 'Elvárt-e a túlóra vagy az, hogy a munkatárs munkaidőn kívül is elérhető legyen.',
    example: 'Évente néhány alkalommal, leltárkor kell bent maradni: „Ritkán”.',
    unknown: BOTH,
  },
  time_shift_work: {
    explain: 'Igényel-e a munkakör váltott műszakot (például délelőtt–délután–éjszaka).',
    example: 'Ha a munkakör kizárólag nappali munkarendben működik: „Nem”.',
    unknown: BOTH,
  },
  // ── Autonómia ────────────────────────────────────────────────────────────
  autonomy_pace: {
    explain: 'Ki vagy mi határozza meg a munka tempóját: a munkatárs maga, vagy külső tényező (gép, sor, ügyfélforgalom).',
    example: 'Futószalag mellett a szalag sebessége szab tempót: „Kötött tempó”.',
    unknown: BOTH,
  },
  autonomy_task_order: {
    explain: 'Eldöntheti-e a munkatárs, milyen sorrendben végzi el a feladatait.',
    example: 'Ha a napi feladatlista adott, de a sorrend szabadon választható: „Főleg szabad sorrend”.',
    unknown: BOTH,
  },
  autonomy_decision: {
    explain: 'Mekkora döntési szabadsága van a munkatársnak a saját munkájában.',
    example: 'Kisebb ügyekben maga dönt, nagyobbakban egyeztet: „Mérsékelt önállóság”.',
    unknown: BOTH,
  },
  autonomy_help_access: {
    explain: 'Ha elakad, mennyire gyorsan és könnyen kaphat segítséget.',
    example: 'Mindig van a közelben tapasztalt kolléga, akit meg lehet kérdezni: „Bármikor azonnal elérhető segítség”.',
    unknown: BOTH,
  },
  // ── Támogatás ────────────────────────────────────────────────────────────
  support_contact_person: {
    explain: 'Van-e név szerint kijelölt személy, akihez a munkatárs kérdéssel, kéréssel fordulhat.',
    example: 'Az első naptól egy megnevezett csoportvezető a kapcsolattartó: „Igen”.',
    unknown: DK,
  },
  support_mentor: {
    explain: 'Segíti-e az új munkatársat egy tapasztalt kolléga a beilleszkedésben.',
    example: 'Az első hónapban egy kolléga mellett dolgozik együtt: „Igen”.',
    unknown: BOTH,
  },
  support_feedback_freq: {
    explain: 'Milyen gyakran kap a munkatárs visszajelzést arról, hogyan halad a munkájával.',
    example: 'Kéthetente rövid egyéni beszélgetés a vezetővel: válaszd a hozzá legközelebbit, a „Heti rendszerességű” lehetőséget.',
    unknown: BOTH,
  },
  support_onboarding_quality: {
    explain: 'Mennyire tervezett és lépésekre bontott a betanítás.',
    example: 'Írott betanítási terv, kijelölt felelős és ellenőrzőlista: „Teljes, strukturált betanítási folyamat”.',
    unknown: DK,
  },
  support_change_notice: {
    explain: 'Ha változik valami (feladat, beosztás, helyszín, eszköz), mennyivel előre szólnak róla.',
    example: 'A beosztás változásáról legalább egy héttel előtte e-mail jön: „Általában előre jelzik”.',
    unknown: BOTH,
  },
  support_visual_instruction: {
    explain: 'Vannak-e képes útmutatók, ábrák, folyamatábrák a feladatokhoz.',
    example: 'A gépek mellett fényképes lépéssor mutatja a beállítást: „Igen”.',
    unknown: DK,
  },
  // ── Fizikai igények ──────────────────────────────────────────────────────
  physical_posture: {
    explain: 'Milyen testhelyzetben telik a munkaidő nagy része.',
    example: 'Íróasztalnál ülve, de óránként felállva iratokért: „Ülő és álló vegyesen”.',
    unknown: DK, // a „vegyesen” válasz lefedi a helyzetfüggést
  },
  physical_lifting: {
    explain: 'Kell-e tárgyakat emelni, cipelni, tolni, és ezek mennyire nehezek.',
    example: 'Néha egy-egy 10 kg-os doboz áthelyezése, de nem minden nap: „Mérsékelt”.',
    unknown: BOTH,
  },
  physical_fine_motor: {
    explain: 'Kell-e apró, pontos kézmozdulatokat végezni (például kis alkatrészekkel, szerszámmal).',
    example: 'Elektronikai alkatrészek forrasztása: „Folyamatos, nagy precizitás”.',
    unknown: BOTH,
  },
  physical_repetitive_motion: {
    explain: 'Mennyire ismétlődik ugyanaz a mozdulat a munka során.',
    example: 'Termékek címkézése egész nap ugyanazzal a mozdulattal: „Folyamatos, erősen ismétlődő mozgássor”.',
    unknown: BOTH,
  },
  physical_outdoor: {
    explain: 'A munkaidő mekkora részét töltik szabad ég alatt.',
    example: 'Kertészeti munka, rossz időben üvegházban: „Főleg kültér”.',
    unknown: BOTH,
  },
  // ── Helyszín ─────────────────────────────────────────────────────────────
  location_type: {
    explain: 'Hol végzik a munkát: irodában, otthonról, ügyfélnél vagy terepen.',
    example: 'Heti három nap irodában, kettő otthonról: „Irodai + táv kombináció”.',
    unknown: DK,
  },
  location_travel: {
    explain: 'Kell-e utazni a munka miatt, például helyszínek vagy ügyfelek között.',
    example: 'Havonta egy-két alkalommal másik telephelyre kell átmenni: „Ritka”.',
    unknown: BOTH,
  },
  location_open_office: {
    explain: 'Egyterű, nyitott irodában dolgozik-e a munkatárs.',
    example: 'Ha mindenki egy nagy, fal nélküli teremben ül: „Igen”.',
    unknown: BOTH,
  },
  location_quiet_space: {
    explain: 'Van-e lehetőség csendesebb helyre húzódni, ha szükséges (például egy üres tárgyaló vagy elkülönített sarok).',
    example: 'Bármikor lefoglalható egy kis csendes szoba: „Igen”.',
    unknown: BOTH,
  },
}

/** Alapértelmezett súgó (ismeretlen kód esetén): mindkét válaszlehetőség marad, nincs kitalált példa. */
export const DEFAULT_QUESTION_HELP: EmployerQuestionHelp = {
  explain: 'Válaszd azt, ami a munkanap nagyobb részére jellemző.',
  example: '',
  unknown: BOTH,
}

export function questionHelp(code: string): EmployerQuestionHelp {
  return EMPLOYER_QUESTION_HELP[code] ?? DEFAULT_QUESTION_HELP
}

export const UNKNOWN_OPTION_HU: Record<EmployerUnknownOption, { label: string; hint: string }> = {
  dont_know: { label: 'Nem tudjuk', hint: 'Most nincs meg ez az információ. Ismeretlenként tároljuk – nem nulla és nem „nincs”.' },
  varies: { label: 'Helyzettől függ', hint: 'Az érték valóban változik (pl. műszak, szezon, helyszín szerint). Ismeretlenként tároljuk, az álláskereső rákérdezhet.' },
}

/** Súgó a varázsló 1. lépésének (alapadatok) mezőihez. */
export const BASICS_FIELD_HELP: Readonly<Record<string, { explain: string; example: string }>> = {
  title: { explain: 'A munkakör hétköznapi neve, ahogy a munkahelyen is hívják. Kerüld a belső rövidítéseket.', example: 'Raktári komissiózó' },
  workplace: { explain: 'Melyik telephelyen végzik ezt a munkát. Új telephelyet a munkáltatói kezdőlapon vehetsz fel.', example: 'Budapesti központi raktár' },
  job_family: { explain: 'A munkakörcsalád segít az álláskeresőknek a hasonló munkák között keresni. Ha bizonytalan vagy, válaszd a legközelebbit.', example: 'Raktározás és logisztika' },
  employment_type: { explain: 'A foglalkoztatás formája. Ha többféle is lehetséges, a leggyakoribbat válaszd, a többit írd az összefoglalóba.', example: 'napi 6 órás foglalkoztatás, hétköznap délelőtt' },
  summary: { explain: '2–3 mondat arról, mi a munka lényege. Írd le úgy, ahogy egy ismerősnek mesélnéd el.', example: 'Rendelések alapján termékeket gyűjtesz össze a polcokról, és előkészíted őket a szállításra.' },
  main_tasks: { explain: 'A leggyakoribb feladatok, soronként egy. Rövid, cselekvő mondatok segítenek a legjobban.', example: 'Termékek kikeresése a raktári lista alapján' },
}

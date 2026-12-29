"use client";

import { useEffect, useState, use } from "react";
import { isIosNativeApp } from "@/lib/vedett-route/native/iosAccount";
import { useFormState, useFormStatus } from "react-dom";
import { LogIn, Mail, ChevronDown, Users } from "lucide-react";
import { signInAction, signUpAction, AuthActionState } from "@/lib/actions/auth";
import Link from "next/link";
import { safeReturnPath, isVedettUtvonalReturnPath } from "@/lib/pwa/safeReturnPath";
import GoogleLoginButton from "@/components/auth/GoogleLoginButton";
import { trackVedettRouteEvent } from "@/lib/vedett-route/analytics";

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn-primary mt-2">
      <LogIn size={18} /> {pending ? "Folyamatban..." : label}
    </button>
  );
}

export default function LoginPage(
  props: {
    searchParams: Promise<{ next?: string; error?: string }>;
  }
) {
  const searchParams = use(props.searchParams);
  // VÉDETT ÚTVONAL NAVIGATION-ONLY PWA sprint (2026-09-21) — ha a Védett
  // Útvonal PWA shell (vagy bármely más hívó) egy "next" visszatérési
  // URL-lel irányított ide, sikeres belépés/regisztráció után oda térünk
  // vissza (lásd lib/actions/auth.ts). safeReturnPath() nyílt redirect
  // ellen véd.
  const safeNext = safeReturnPath(searchParams?.next, "/profil");
  // VÉDETT ÚTVONAL AUTH MODE (2026-10-03): ugyanaz a VédettSarok fiók és
  // ugyanazok az actionök; csak a megjelenés egyszerűsödik (nincs Google, nincs
  // közösségi opt-in). Normál /belepes (next nélkül) VÁLTOZATLAN.
  const vuMode = isVedettUtvonalReturnPath(searchParams?.next);
  // A /auth/callback csak ISMERT kódokat küld; a nyers hibaszöveg nem jelenik meg.
  const oauthError =
    searchParams?.error === "oauth_failed"
      ? "A Google-belépés nem sikerült. Próbáld újra, vagy lépj be e-mailben."
      : searchParams?.error === "oauth_cancelled"
        ? "A Google-belépés megszakadt."
        : null;
  const [mode, setMode] = useState<"belepes" | "regisztracio">("belepes");
  // App Review 4.8: natív iOS-ben nincs Google-belépés, így a "vagy" elválasztó sem.
  const [iosNative, setIosNative] = useState<boolean | null>(null);
  useEffect(() => {
    setIosNative(isIosNativeApp());
  }, []);
  const [showEmail, setShowEmail] = useState(true);
  const [joinCommunity, setJoinCommunity] = useState(false);
  const [communityRole, setCommunityRole] = useState("szulo");
  const [communityCity, setCommunityCity] = useState("");
  const [signInState, signInFormAction] = useFormState<AuthActionState, FormData>(signInAction, null);
  const [signUpState, signUpFormAction] = useFormState<AuthActionState, FormData>(signUpAction, null);

  const state = mode === "belepes" ? signInState : signUpState;

  return (
    <div className="mx-auto max-w-md px-4 py-12 sm:px-6">
      {vuMode ? (
        <div data-testid="vedett-utvonal-auth-mode">
          <div className="flex items-center gap-2.5">
            <img src="/vedett-utvonal-logo-icon.png" alt="" aria-hidden="true" className="h-[35px] w-auto" />
            <img src="/vedett-utvonal-wordmark.png" alt="Védett Útvonal" className="h-[22px] w-auto" />
          </div>
          <h1 className="mt-5 text-2xl font-extrabold text-gray-900">Belépés a Védett Útvonalhoz</h1>
          <p className="mt-1.5 text-sm text-gray-500">
            VédettSarok-fiókkal lépsz be — ha még nincs fiókod, a regisztrációddal ugyanilyen
            VédettSarok-fiókot hozol létre.
          </p>
          <Link
            href="/vedett-utvonal"
            className="mt-3 inline-block text-sm font-semibold text-sni-brand-blue hover:underline"
          >
            Vissza a Védett Útvonalhoz
          </Link>

          {/* Google belépés: ugyanaz a VédettSarok fiók; natív Capacitorban a
              Browser + deep link flow, böngészőben a webes OAuth. */}
          {oauthError && (
            <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{oauthError}</p>
          )}
          <div className="mt-5 flex flex-col gap-3">
            <GoogleLoginButton next={safeNext} />
          </div>
          {iosNative === false && (
            <div className="mt-5 flex items-center gap-3">
              <div className="h-px flex-1 bg-gray-200" />
              <span className="text-xs font-medium uppercase tracking-wide text-gray-600">vagy</span>
              <div className="h-px flex-1 bg-gray-200" />
            </div>
          )}
        </div>
      ) : (
        <>
          <h1 className="text-2xl font-extrabold text-gray-900">Üdv a VédettSaroknál</h1>
          <p className="mt-1.5 text-sm text-gray-600">
            Lépj be e-maillel vagy regisztrálj új fiókot.
          </p>

          {/* Közösségi belépés (Google) */}
          <div className="mt-6 flex flex-col gap-3">
            <GoogleLoginButton />
          </div>

          {iosNative === false && (
            <div className="mt-5 flex items-center gap-3">
              <div className="h-px flex-1 bg-gray-200" />
              <span className="text-xs font-medium uppercase tracking-wide text-gray-600">vagy</span>
              <div className="h-px flex-1 bg-gray-200" />
            </div>
          )}
        </>
      )}

      {/* E-mailes belépés */}
      <div className="mt-5">
        <button
          onClick={() => setShowEmail((v) => !v)}
          className="flex w-full items-center justify-between rounded-2xl border border-gray-200 bg-white px-4 py-3 text-sm font-semibold text-gray-700 shadow-soft hover:border-sni-brand-teal/40"
        >
          <span className="flex items-center gap-2">
            <Mail size={17} className="text-gray-400" />
            Belépés e-maillel
          </span>
          <ChevronDown
            size={17}
            className={`text-gray-400 transition-transform duration-200 ${showEmail ? "rotate-180" : ""}`}
          />
        </button>

        {showEmail && (
          <div className="mt-3 rounded-2xl border border-gray-200 bg-white p-5 shadow-soft">
            <div className="mb-4 inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
              <button
                onClick={() => setMode("belepes")}
                className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-all ${
                  mode === "belepes" ? "bg-white shadow-sm text-sni-brand-navy" : "text-gray-500 hover:text-gray-700"
                }`}
              >
                Belépés
              </button>
              <button
                onClick={() => setMode("regisztracio")}
                className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-all ${
                  mode === "regisztracio" ? "bg-white shadow-sm text-sni-brand-navy" : "text-gray-500 hover:text-gray-700"
                }`}
              >
                Regisztráció
              </button>
            </div>

            {state?.info ? (
              <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{state.info}</p>
            ) : mode === "belepes" ? (
              <form action={signInFormAction} onSubmit={() => trackVedettRouteEvent("login_started", { authState: "anonymous" })} className="flex flex-col gap-4">
                <div>
                  <label htmlFor="login-email" className="block text-sm font-medium text-gray-700">Email</label>
                  <input id="login-email" type="email" name="email" className="input-field mt-1.5" required />
                </div>
                <div>
                  <label htmlFor="login-password" className="block text-sm font-medium text-gray-700">Jelszó</label>
                  <input id="login-password" type="password" name="password" className="input-field mt-1.5" required minLength={6} />
                </div>
                {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
                <input type="hidden" name="next" value={safeNext} />
                <SubmitButton label="Belépés" />
                <p className="text-center text-xs text-gray-600">
                  <a href="/elfelejtett-jelszo" className="font-medium text-teal-800 underline-offset-2 hover:underline focus:outline-none focus:ring-2 focus:ring-sni-brand-teal rounded">
                    Elfelejtetted a jelszavad?
                  </a>
                </p>
              </form>
            ) : (
              <form action={signUpFormAction} onSubmit={() => trackVedettRouteEvent("registration_started", { authState: "anonymous" })} className="flex flex-col gap-4">
                <div>
                  <label htmlFor="signup-displayname" className="block text-sm font-medium text-gray-700">Becenév</label>
                  <input id="signup-displayname" name="displayName" className="input-field mt-1.5" placeholder="Pl. Anna" required />
                </div>
                <div>
                  <label htmlFor="signup-email" className="block text-sm font-medium text-gray-700">Email</label>
                  <input id="signup-email" type="email" name="email" className="input-field mt-1.5" required />
                </div>
                <div>
                  <label htmlFor="signup-password" className="block text-sm font-medium text-gray-700">Jelszó</label>
                  <input id="signup-password" type="password" name="password" className="input-field mt-1.5" required minLength={6} />
                </div>

                {/* Közösségi csatlakozás opt-in (VU módban rejtve) */}
                {!vuMode && (
                <div className="rounded-xl border border-sni-brand-teal/30 bg-[#f0fbfa] px-4 py-4 space-y-3">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      name="joinCommunity"
                      checked={joinCommunity}
                      onChange={(e) => setJoinCommunity(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-sni-brand-teal"
                    />
                    <div>
                      <span className="flex items-center gap-1.5 text-sm font-semibold text-gray-800">
                        <Users size={15} className="text-sni-brand-teal" />
                        Csatlakozom a VédettSarok Közösséghez
                      </span>
                      <p className="mt-0.5 text-xs text-gray-500">
                        Megjelenhetsz a közösségi térképen, és kapcsolatba léphetsz más szülőkkel, érintettekkel, szakemberekkel.
                      </p>
                    </div>
                  </label>

                  {joinCommunity && (
                    <div className="ml-7 space-y-3 border-t border-sni-brand-teal/20 pt-3">
                      <div>
                        <label htmlFor="signup-role" className="block text-xs font-medium text-gray-600 mb-1">Szerepkör</label>
                        <select id="signup-role"
                          name="communityRole"
                          value={communityRole}
                          onChange={(e) => setCommunityRole(e.target.value)}
                          className="input-field text-sm"
                        >
                          <option value="szulo">Szülő / hozzátartozó</option>
                          <option value="erintett_felnott">Érintett felnőtt</option>
                          <option value="szakember">Szakember</option>
                          <option value="egyeb">Egyéb</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="signup-city" className="block text-xs font-medium text-gray-600 mb-1">Település *</label>
                        <input id="signup-city"
                          name="communityCity"
                          value={communityCity}
                          onChange={(e) => setCommunityCity(e.target.value)}
                          className="input-field text-sm"
                          placeholder="pl. Budapest"
                        />
                        <p className="mt-1 text-xs text-gray-600">
                          Csak város/kerület szinten jelensz meg — pontos cím nem látható.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
                )}

                {/* Hírlevél opt-out */}
                <div className="rounded-xl bg-blue-50 px-4 py-3">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      name="noNewsletter"
                      className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-sni-brand-teal"
                    />
                    <span className="text-sm text-gray-700">
                      Nem kérek hírlevelet
                    </span>
                  </label>
                  <p className="mt-1.5 text-xs text-gray-500 pl-7">
                    Alapértelmezésként feliratkozol a VédettSarok hírlevélre.
                    A hírlevélről bármikor leiratkozhatsz a profilodban.
                  </p>
                </div>

                {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
                <input type="hidden" name="next" value={safeNext} />
                <SubmitButton label="Regisztráció" />
              </form>
            )}
          </div>
        )}
      </div>

      <p className="mt-6 text-center text-xs text-gray-600">
        A hírlevélről bármikor leiratkozhatsz a profilodban.
      </p>
    </div>
  );
}

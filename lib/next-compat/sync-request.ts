// Next.js 15 átmeneti kompatibilitási réteg (biztonsági frissítés 14.x → 15.5.x).
// A Next 15-ben a cookies()/headers() Promise-t ad; a szinkron elérés a Next 15-ben még
// támogatott (UnsafeUnwrapped*), de elavult. Ez a réteg a meglévő szinkron hívási helyeket
// változatlan viselkedéssel tartja meg; a végleges migráció (await) külön, modulonként történik.
import { cookies as cookiesAsync, headers as headersAsync, type UnsafeUnwrappedCookies, type UnsafeUnwrappedHeaders } from "next/headers";

export const cookies = (): UnsafeUnwrappedCookies => cookiesAsync() as unknown as UnsafeUnwrappedCookies;
export const headers = (): UnsafeUnwrappedHeaders => headersAsync() as unknown as UnsafeUnwrappedHeaders;

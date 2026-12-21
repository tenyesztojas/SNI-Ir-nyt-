/**
 * A dinamikus útvonal-paramétert a Next 15 URL-kódolt formában adja át (pl. `rendezetts%C3%A9g`); a sprint3 seed két
 * munkakörcsaládjának slugja ékezetes, ezért dekódolás nélkül az adatlapjuk 404 volt. Hibás kódolás esetén a nyers érték marad.
 */
export function decodeSlugParam(raw: string): string {
  try { return decodeURIComponent(raw) } catch { return raw }
}

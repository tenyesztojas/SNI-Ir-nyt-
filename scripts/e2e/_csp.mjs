// CSP-sértések gyűjtése egy böngészőkontextusban (közös E2E-segéd).
// Háttér: a 985429a production-postflight a Zod 4 eval-próbájából eredő CSP-sértést talált, amelyet a helyi E2E nem figyelt.
export async function watchCsp(ctx, sink) {
  await ctx.exposeBinding('__vkCspViolation', (_src, v) => { sink.push(v) })
  await ctx.addInitScript(() => document.addEventListener('securitypolicyviolation', e =>
    window.__vkCspViolation(`${location.pathname}: ${e.violatedDirective} ${e.blockedURI} @ ${e.sourceFile}:${e.lineNumber}`)))
}

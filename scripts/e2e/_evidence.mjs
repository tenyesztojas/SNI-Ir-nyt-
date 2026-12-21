// Futásazonosító a strukturált E2E-eredményekben: a readiness ezzel (nem fájl-időbélyeggel) azonosítja az aktuális futást.
// A futtató (run-e2e-windows.ps1) állítja be; hiányában null – az ilyen eredmény bizonyítékként nem fogadható el.
export const evidence = (env = process.env) => ({
  run_id: env.VK_E2E_RUN_ID || null, commit: env.VK_E2E_COMMIT || null, scope: env.VK_E2E_SCOPE || null,
})

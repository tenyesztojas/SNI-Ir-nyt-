// F28 – a _watchdog.mjs eseményhurok-független végső határideje (külön szál). A fő szál blokkolása esetén is lefut:
// szinkron WATCHDOG-sort ír a stdout-ra (a futtatónál ez fájl – nem blokkol), majd a SAJÁT folyamatot leállítja.
const { workerData } = require('node:worker_threads')
const fs = require('node:fs')
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData.ms)
try { fs.writeSync(1, `WATCHDOG: kemény határidő (${Math.round(workerData.ms / 1000)} s) – a fő szál nem válaszolt, a folyamat leállítva\n`) } catch {}
process.kill(workerData.pid, 'SIGKILL')

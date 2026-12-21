// Next.js kliensoldali indítófájl: minden alkalmazáskód előtt fut a böngészőben.
// Zod 4: a JIT-képesség próbája (`Function("")`) a szigorú CSP-nk (nonce + strict-dynamic, 'unsafe-eval' nélkül)
// alatt CSP-sértést (script-src eval) vált ki. A jitless mód ugyanazt az ellenőrzést végzi eval nélkül –
// a CSP nem lazul, a validáció viselkedése változatlan.
import { config } from 'zod'

config({ jitless: true })

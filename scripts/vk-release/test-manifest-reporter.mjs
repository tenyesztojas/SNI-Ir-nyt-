// node --test riporter: fájlonkénti és tesztesetenkénti manifest (JSON Lines). Platformfüggetlen összevetéshez
// (Linux ↔ Windows): az útvonal repó-relatív, '/'-elválasztóval; a teszt neve, beágyazási szint és állapot.
import { relative, sep } from 'node:path'
export default async function* manifest(source) {
  for await (const ev of source) {
    if (ev.type !== 'test:pass' && ev.type !== 'test:fail') continue
    const d = ev.data
    if (d.details?.type === 'suite') continue
    const file = d.file ? relative(process.cwd(), d.file).split(sep).join('/') : null
    const status = ev.type === 'test:fail' ? 'fail' : d.skip ? 'skip' : d.todo ? 'todo' : 'pass'
    yield JSON.stringify({ file, name: d.name, nesting: d.nesting, status }) + '\n'
  }
}

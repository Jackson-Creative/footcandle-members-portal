// Render an "Around Town" area-screenings email from an edition file.
//   npx tsx --tsconfig tsconfig.json scripts/area-screenings.ts email-editions/area-screenings/<date>.json [outDir]
// Writes <outDir>/body.html (inner HTML for the queue's html_body), body.txt,
// subject.txt and preview.html (wrapped exactly as the send engine wraps it).
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { renderAreaScreenings, type AreaEdition } from '../src/lib/areaScreenings'
import { renderEmail, personalizeHtml } from '../src/lib/email'

const [file, outDir = 'out/area-screenings'] = process.argv.slice(2)
if (!file) { console.error('usage: scripts/area-screenings.ts <edition.json> [outDir]'); process.exit(1) }
const r = renderAreaScreenings(JSON.parse(readFileSync(file, 'utf8')) as AreaEdition)
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'body.html'), r.html)
writeFileSync(join(outDir, 'body.txt'), r.text)
writeFileSync(join(outDir, 'subject.txt'), r.subject)
writeFileSync(join(outDir, 'preview.html'), renderEmail(personalizeHtml(r.html, { email: 'member@example.com', first_name: 'Alan' })))
console.log(`wrote ${outDir} — ${r.subject}`)

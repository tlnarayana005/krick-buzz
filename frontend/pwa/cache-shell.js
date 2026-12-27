import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const files = readdirSync('dist', { recursive: true, withFileTypes: true })
  .filter(file => file.isFile() && file.name !== 'sw.js')
  .map(file => (file.parentPath + '/' + file.name).replaceAll('\\', '/').slice(4))
const worker = readFileSync(new URL('./worker.js', import.meta.url), 'utf8')
const hash = createHash('sha256').update(worker)
for (const path of files) hash.update(path).update(readFileSync('dist' + path))
const version = hash.digest('hex').slice(0, 12)
writeFileSync('dist/sw.js', `const cacheName = 'krikbuzz-${version}'\nconst shell = ${JSON.stringify(files)}\n` + worker)

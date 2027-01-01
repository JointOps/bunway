// Run with node scripts/check-docs-search.mjs after the production docs build.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

const dist = new URL('../docs/.vitepress/dist/', import.meta.url)
const chunks = new URL('assets/chunks/', dist)
const index = readdirSync(chunks).find(name => /^lookup\..+\.js$/.test(name))
assert(index, 'Missing search chunk. Run bun run docs:build first.')
for (const path of ['index.html', 'guide/upgrade.html']) {
  assert(!readFileSync(new URL(path, dist), 'utf8').includes(index), 'Search must load on demand')
}
const { search } = await import(new URL(index, chunks))
for (const [query, url] of Object.entries({
  'app.get': '/api/classes/BunWayApp#get',
  'res.json()': '/api/classes/BunResponse#json',
  'req.params': '/api/classes/BunRequest#params',
  'jwtSign': '/api/functions/jwtSign',
  'BunRequest': '/api/classes/BunRequest',
  'upgarde': '/guide/upgrade',
  'guard order': '/guide/upgrade',
  'how to install': '/guide/getting-started',
  'websoket': '/guide/websockets',
  'rate limit': '/middleware/rate-limit',
  'auth middleware': '/middleware/auth',
  'middleware': '/middleware/',
  'API': '/api/'
})) {
  assert.equal(search(query)[0]?.url, url, query)
}
assert.deepEqual(search('xxddyyqzz'), [])
assert.deepEqual(search('   '), [])
console.log('Docs search checks passed')

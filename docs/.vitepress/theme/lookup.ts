import { data } from './catalog.data'
import type { Entry } from './catalog.data'

function normalize(s: string) {
  return s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}
const compact = (s: string) => s.replaceAll(' ', '')
const entries = data.map((item) => {
  const title = normalize(item.title),
    aliases = normalize(item.aliases),
    section = normalize(item.section)
  const key = [title, aliases].join(' ')
  return { item, title, aliases, section, key, words: key.split(' '), body: normalize(item.text) }
})

// One insertion, deletion, substitution or adjacent transposition on a title word.
function near(word: string, term: string) {
  if (term.length < 4 || Math.abs(word.length - term.length) > 1) return false
  let i = 0
  while (i < term.length && word[i] === term[i]) i++
  if (word.length !== term.length)
    return word.length > term.length
      ? word.slice(i + 1) === term.slice(i)
      : word.slice(i) === term.slice(i + 1)
  return (
    word.slice(i + 1) === term.slice(i + 1) ||
    (word[i] === term[i + 1] && word[i + 1] === term[i] && word.slice(i + 2) === term.slice(i + 2))
  )
}
export function search(raw: string): Entry[] {
  const query = normalize(raw).replace(/^how (?:do i|to) /, '')
  if (!query) return []
  const terms = query.split(' '),
    flat = compact(query)
  // Keep member searches together. "res" alone also matches "results".
  const member = /^(?:app|router|req|res)\.\w/i.test(raw)
  const hits = []
  for (const e of entries) {
    const { item, title, key, aliases, words, body, section } = e
    const api = item.group === 'API'
    const exact = compact(title) === flat
    let score = 0
    if (item.url === '/' + query + '/') score = 1200
    else if (api && aliases && compact(aliases) === flat) score = 1100
    else if (api && exact && item.section === 'classes') score = 1080
    else if (!api && !item.section && aliases.includes(query) && terms.length > 1) score = 1010
    else if (api && aliases && aliases.split(' ').slice(1).join(' ') === query) score = 780
    else if (exact) score = api && !/[.(]/.test(raw) ? 850 : 1000
    else if (!api && item.aliases.split(' ').some((a) => compact(normalize(a)) === flat)) score = 880
    else if (key.includes(query)) score = title.startsWith(query) ? 680 : 540
    else if (compact(key).includes(flat)) score = 420
    else if (member && body.includes(query)) score = 400
    else if (member && !aliases.startsWith(terms[0] + ' ')) continue
    else {
      for (const t of terms) {
        if (words.some((w) => w.startsWith(t))) score += 90
        else if (words.some((w) => near(w, t))) score += 65
        else if (section.includes(t)) score += 35
        else if (t.length >= 2 && body.includes(t)) score += 12
        else {
          score = 0
          break
        }
      }
      score = Math.min(score, 380)
    }
    if (!score) continue
    if (!api && !item.section) score += 60
    if (item.url === '/middleware/#' + query) score -= 220
    if (!api && item.section && item.url.startsWith('/middleware/#')) score -= 100
    if (body.includes(query)) score += 24
    if (raw.includes('.') && api) score += 80
    hits.push({ item, score })
  }
  return hits
    .sort((a, b) => b.score - a.score || a.item.title.length - b.item.title.length)
    .map((h) => h.item)
}

import { createContentLoader } from 'vitepress'
import { existsSync, readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { resolve } from 'node:path'

export type Entry = {
  title: string
  section: string
  url: string
  group: string
  text: string
  aliases: string
}
export declare const data: Entry[]

const aliases: Record<string, string> = {
  '/guide/getting-started':
    'install installation quickstart quick start setup first server get started hello world bun add bunway',
  '/guide/upgrade': 'upgrade upgrading migration from 1.x 2.0 guard order authentication before routes',
  '/guide/performance': 'benchmark benchmarks speed throughput latency req/s',
  '/guide/overview': 'overview introduction what is bunway',
  '/guide/router': 'routes routing router path parameters',
  '/guide/express-migration': 'express migration migrate from express',
  '/guide/compatibility': 'express compatibility packages ecosystem',
  '/guide/websockets': 'websocket ws socket',
  '/guide/request-response': 'request response req res',
  '/middleware/': 'middleware catalog built in',
  '/middleware/auth': 'auth middleware authentication login',
  '/middleware/security': 'security helmet headers',
  '/middleware/body-parsing': 'body parser json urlencoded text raw',
  '/middleware/file-uploads': 'upload multipart multer',
  '/middleware/cookies': 'cookie parser cookieParser',
  '/middleware/sse': 'server sent events streaming',
  '/community/build-together': 'roadmap contribute contributing',
}

function plain(html: string) {
  return html
    .replace(/<a class="header-anchor"[^>]*>.*?<\/a>/gs, '')
    .replace(/<\/(?:p|li|tr|td|th|pre|div|h\d)>|<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

// Read TypeDoc's compressed JSON as data, without executing the generated script.
function apiEntries(): Entry[] {
  const file = resolve(__dirname, '../../public/api/assets/search.js')
  if (!existsSync(file)) return [] // docs:dev can run before TypeDoc
  const encoded = readFileSync(file, 'utf8').match(/window\.searchData\s*=\s*"([^"]+)"/)?.[1]
  if (!encoded) throw new Error('Unexpected TypeDoc index format')
  const { rows } = JSON.parse(inflateSync(Buffer.from(encoded, 'base64')).toString())
  const prefixes: Record<string, string> = {
    BunRequest: 'req',
    BunResponse: 'res',
    BunWayApp: 'app',
    Router: 'router',
  }
  return rows.map(({ name, url, parent }: { name: string; url: string; parent?: string }) => ({
    title: parent ? parent + '.' + name : name,
    section: url.split('/')[0],
    url: '/api/' + url.replace(/\.html(?=#|$)/, ''),
    group: 'API',
    text: '',
    aliases: parent && prefixes[parent] ? prefixes[parent] + '.' + name : '',
  }))
}

export default createContentLoader(['guide/**/*.md', 'middleware/**/*.md', 'community/**/*.md'], {
  render: true,
  transform(pages) {
    const entries: Entry[] = [
      {
        title: 'API reference',
        section: 'TypeDoc',
        group: 'API',
        url: '/api/',
        text: 'Functions, classes, interfaces and types',
        aliases: 'api reference typedoc',
      },
      {
        title: 'Interactive route examples',
        section: 'bunWay',
        group: 'Guide',
        url: '/#example',
        text: 'Read a parameter, check server health or echo a JSON body.',
        aliases: 'playground demo examples',
      },
      {
        title: 'Guard order in 3D',
        section: 'bunWay',
        group: 'Guide',
        url: '/#guard',
        text: 'Compare authorized and anonymous requests.',
        aliases: '3d threejs guard demo',
      },
    ]
    for (const page of pages) {
      const { url, html = '', frontmatter } = page
      const group = url.startsWith('/middleware/')
        ? 'Middleware'
        : url.startsWith('/community/')
          ? 'Community'
          : 'Guide'
      const heads = Array.from(html.matchAll(/<h([1-6])\b[^>]*\bid="([^"]+)"[^>]*>(.*?)<\/h\1>/gs))
      const title = frontmatter.title || plain(heads[0]?.[3] || url)
      if (!heads.length) throw new Error('No searchable headings in ' + url)
      heads.forEach(([tag, level, id, heading], i) => {
        const root = level === '1'
        entries.push({
          group,
          title: root ? title : plain(heading),
          section: root ? '' : title,
          url: root ? url : url + '#' + id,
          aliases: root ? [url.split('/').pop(), aliases[url]].filter(Boolean).join(' ') : '',
          text: plain(
            (root ? (frontmatter.description || '') + ' ' : '') +
              html.slice(heads[i].index! + tag.length, heads[i + 1]?.index)
          ),
        })
      })
    }
    return entries.concat(apiEntries())
  },
})

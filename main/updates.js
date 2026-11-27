'use strict'
// Update-Hinweis: fragt bei GitHub nach der neuesten veröffentlichten Version und meldet nur, ob es eine neuere gibt.
// Es wird nichts heruntergeladen oder installiert. Geöffnet wird ausschließlich die Release-Seite des eigenen Projekts.
const REPO = 'jellystream-app/tonwerk'
const DEFAULT_API = `https://api.github.com/repos/${REPO}/releases/latest`
const FALLBACK_PAGE = `https://github.com/${REPO}/releases/latest`

// "v1.2.3", "1.2.3-beta.1" -> { n: [1,2,3], pre: 'beta.1' }; alles andere ist keine Version
function parse(v) {
  const m = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-([0-9A-Za-z.-]{1,40}))?(?:\+[0-9A-Za-z.-]*)?$/.exec(String(v == null ? '' : v).trim())
  return m ? { n: [+m[1], +m[2], +m[3]], pre: m[4] || '' } : null
}
// -1: a ist älter, 0: gleich, 1: a ist neuer. Eine Vorabversion ist älter als die fertige Version.
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a.n[i] !== b.n[i]) return a.n[i] < b.n[i] ? -1 : 1
  if (a.pre === b.pre) return 0
  if (!a.pre) return 1
  if (!b.pre) return -1
  return a.pre < b.pre ? -1 : 1
}
// Nur Seiten dieses Projekts auf github.com, ohne Zugangsdaten, Port, Suchteil oder Anker. Alles andere: leer.
function releaseUrl(u) {
  try {
    const x = new URL(String(u))
    if (x.protocol !== 'https:' || x.hostname !== 'github.com' || x.username || x.password || x.port) return ''
    if (!x.pathname.startsWith(`/${REPO}/`) || x.pathname.includes('..') || x.pathname.includes('//')) return ''
    x.search = ''; x.hash = ''; return x.href
  } catch { return '' }
}

// fetchJson(url) -> { status, body, error? }. Wirft nie.
async function check({ fetchJson, current, api }) {
  const cur = parse(current)
  if (!cur) return { state: 'error', latest: '', url: '', error: 'Eigene Version ist unlesbar' }
  let r
  try { r = await fetchJson(api || DEFAULT_API) } catch (e) { r = { status: 0, error: String(e && e.message || e) } }
  if (!r || r.status === 0) return { state: 'error', latest: '', url: '', error: 'Keine Verbindung zu GitHub' }
  if (r.status === 404) return { state: 'none', latest: '', url: '', error: '' }
  if (r.status === 403 || r.status === 429) return { state: 'error', latest: '', url: '', error: 'GitHub begrenzt die Anfragen gerade, später erneut versuchen' }
  if (r.status !== 200 || !r.body || typeof r.body !== 'object') return { state: 'error', latest: '', url: '', error: `GitHub antwortet mit ${r.status}` }
  const b = r.body
  if (b.draft === true || b.prerelease === true) return { state: 'none', latest: '', url: '', error: '' }
  const tag = parse(b.tag_name)
  if (!tag) return { state: 'error', latest: '', url: '', error: 'Die Version der Veröffentlichung ist unlesbar' }
  const latest = `${tag.n.join('.')}${tag.pre ? '-' + tag.pre : ''}`
  if (compare(tag, cur) <= 0) return { state: 'current', latest, url: '', error: '' }
  return { state: 'new', latest, url: releaseUrl(b.html_url) || FALLBACK_PAGE, error: '' }
}

module.exports = { parse, compare, releaseUrl, check, REPO, DEFAULT_API, FALLBACK_PAGE }

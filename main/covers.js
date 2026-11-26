// Öffentliche Cover für den Discord-Status. Jellyfin-Cover sind nicht öffentlich erreichbar und dürfen nie nach außen,
// deshalb wird zu jedem Titel ein Cover bei iTunes und YouTube Music gesucht. Beide laufen gleichzeitig, der erste gültige Treffer gewinnt.
// Gespeichert wird das Ergebnis (auch "nichts gefunden"), damit derselbe Titel beim nächsten Mal sofort ein Cover hat.
const m = require('./spmatch')
const D = require('./discord')

const TTL_HIT = 30 * 24 * 3600 * 1000, TTL_MISS = 24 * 3600 * 1000, TIMEOUT = 5000
const keyOf = t => m.nt(t.title) + '|' + m.na(String(t.artist || '').split(',')[0])
// Für Cover gilt: Der Titel muss (nach Entfernen von Zusätzen wie "Remastered") gleich sein, der Künstler muss passen, die Dauer darf nur wenig abweichen.
// Teiltreffer wie "Lied" gegen "Ganz anderes Lied" werden bewusst nicht akzeptiert: Ein falsches Cover ist schlimmer als keins.
function exact(q, list) {
  let best = null, bs = -1
  for (const c of list) {
    if (m.nt(c.title) !== m.nt(q.t)) continue
    if (!m.na((c.artist || '') + ' ' + (c.albumArtist || '')).includes(m.na(q.a))) continue
    const diff = q.d && c.duration ? Math.abs(q.d - c.duration) : 0
    if (diff > 20) continue
    // Die Variante ("Live", "Remix", …) wird am ROHEN Titel erkannt: nt() entfernt solche Zusätze beim Vergleich, das wäre hier falsch.
    const variant = x => /\b(live|remix|karaoke|cover|instrumental|sped up|slowed|acoustic|akustik|demo|reprise)\b/i.test(String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
    if (variant(c.title) !== variant(q.t)) { if (variant(c.title)) continue; }
    const sc = 10 - Math.min(9, diff / 2) + (q.al && m.na(c.album) === m.na(q.al) ? 2 : 0)
    if (sc > bs) { bs = sc; best = c }
  }
  return best
}
const first = t => ({ t: t.title, a: String(t.artist || '').split(',')[0].trim(), al: t.album || '', d: t.duration || 0 })

// Der erste Treffer, der nicht leer ist. Endet leer, wenn alle leer sind oder die Zeit abläuft.
function firstHit(promises, ms) {
  return new Promise(res => {
    let open = promises.length, done = false
    const end = v => { if (!done) { done = true; clearTimeout(to); res(v) } }
    const to = setTimeout(() => end(''), ms)
    if (!open) return end('')
    for (const p of promises) Promise.resolve(p).then(v => { if (v) end(v); else if (--open === 0) end('') }, () => { if (--open === 0) end('') })
  })
}

function create({ store, fetchJson, ytSearch, now = () => Date.now(), timeout = TIMEOUT } = {}) {
  const inflight = new Map()

  const itunes = async t => {
    const q = first(t); if (!q.a) return ''
    const d = await fetchJson('https://itunes.apple.com/search?media=music&entity=song&limit=6&term=' + encodeURIComponent(q.t + ' ' + q.a))
    const c = (d.results || []).map(x => ({ title: x.trackName, artist: x.artistName, album: x.collectionName, duration: (x.trackTimeMillis || 0) / 1000, url: x.artworkUrl100 })).filter(x => x.url)
    const b = exact(q, c)
    return b ? D.publicImage(D.sized(b.url, 600)) : ''
  }
  const youtube = async t => {
    const q = first(t); if (!q.a) return ''
    const list = await ytSearch(q.t + ' ' + q.a)
    const b = exact(q, list)
    return b && b.coverUrl ? D.publicImage(D.sized(b.coverUrl, 512)) : ''
  }

  async function resolve(t) {
    if (!t) return ''
    // YouTube-Titel bringen ein öffentliches Cover schon mit
    if (t.src === 'yt' || t.src === 'plug') { const own = D.publicImage(D.sized(t.coverUrl || '', 512)); if (own) return own }
    if (t.src === 'yt') return ''
    const k = 'dcover:' + keyOf(t); if (k === 'dcover:|') return ''
    const c = store && store.cget(k)
    if (c && now() - c.ts < (c.v ? TTL_HIT : TTL_MISS)) return D.publicImage(c.v) || ''
    if (inflight.has(k)) return inflight.get(k)
    const p = firstHit([itunes(t), youtube(t)], timeout).then(url => { if (store) store.cset(k, url || ''); return url }).finally(() => inflight.delete(k))
    inflight.set(k, p)
    return p
  }
  return { resolve }
}

module.exports = { create, firstHit, keyOf, exact }

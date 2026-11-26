// Bild-Pipeline: tw://img/<id>?w=<px> – Token bleibt im Main, Plattencache, Fallbacks
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const jf = require('./jellyfin')
const yt = require('./yt')
const store = require('./store')

const DIR = path.join(store.DIR, 'img')
fs.mkdirSync(DIR, { recursive: true })
const SIZES = [64, 128, 300, 400, 640, 800]
const snap = w => SIZES.find(s => s >= w) || 800
const inflight = new Map()
const MISS_TTL = 6 * 3600 * 1000
const misses = new Map()

const keyOf = (id, w) => crypto.createHash('sha1').update(id + '|' + w).digest('hex')

// YouTube-Thumbnails (lh3/ytimg) auf gewünschte Größe umschreiben
function ytSized(url, w) {
  if (/googleusercontent\.com|ggpht\.com/.test(url)) return url.replace(/=w\d+-h\d+[^?]*$/, `=w${w}-h${w}-l90-rj`).replace(/=s\d+[^?]*$/, `=s${w}`)
  return url
}

// Warteschlange: max. 6 Bildanfragen gleichzeitig (Homeserver schonen)
let running = 0; const waitQ = []
const slot = () => new Promise(res => { const go = () => { running++; res() }; running < 6 ? go() : waitQ.push(go) })
const free = () => { running--; const n = waitQ.shift(); if (n) n() }

async function download(url, tries = 2) {
  await slot()
  try {
    for (let n = 1; ; n++) {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(5000) })
        if (r.status === 404) throw new Error('HTTP 404')
        if (!r.ok) throw new Error('HTTP ' + r.status)
        return await body(r)
      } catch (e) { if (/404|kein Bild/.test(e.message) || n >= tries) throw e }
    }
  } finally { free() }
}
async function body(r) {
  const type = r.headers.get('content-type') || ''
  if (!type.startsWith('image/')) throw new Error('kein Bild')
  return { buf: Buffer.from(await r.arrayBuffer()), type }
}
const stats = { server: 0, fallback: 0, none: 0 }

// Künstlername -> Bild-URL (YouTube Music), Ergebnis dauerhaft gemerkt
async function artistFallback(name) {
  const k = 'artimg:' + name.toLowerCase()
  const c = store.cget(k); if (c) return c.v || ''
  let url = ''
  try { const r = await yt.artistImg(name); url = (r && r.url) || '' } catch { return '' }
  store.cset(k, url)
  return url
}

let albumOf = () => ''
const setAlbumLookup = f => { albumOf = f }

async function resolve(id, w) {
  if (id.startsWith('aal:')) { const a = albumOf(decodeURIComponent(id.slice(4))); return a ? jf.imageUrl(a, w) : '' }
  if (id.startsWith('jf:')) return jf.imageUrl(id.slice(3), w)
  if (id.startsWith('url:')) return ytSized(decodeURIComponent(id.slice(4)), w)
  if (id.startsWith('art:')) return artistFallback(decodeURIComponent(id.slice(4))).then(u => u && ytSized(u, w))
  return ''
}

async function get(id, wReq) {
  const w = snap(wReq || 300)
  const key = keyOf(id, w)
  const f = path.join(DIR, key)
  if (fs.existsSync(f)) return { file: f, type: fs.readFileSync(f + '.t', 'utf8') }
  if (misses.get(key) > Date.now()) return null
  if (inflight.has(key)) return inflight.get(key)
  const job = (async () => {
    try {
      const url = await resolve(id, w)
      if (!url) throw new Error('keine URL')
      const { buf, type } = await download(url)
      fs.writeFileSync(f, buf); fs.writeFileSync(f + '.t', type)
      if (id.startsWith('jf:')) stats.server++; else if (/^(art|aal):/.test(id)) stats.fallback++
      return { file: f, type }
    } catch (e) {
      misses.set(key, Date.now() + (/HTTP 404|keine URL/.test(e.message) ? MISS_TTL : 15000))
      return null
    } finally { inflight.delete(key) }
  })()
  inflight.set(key, job)
  return job
}

let plLookup = () => null
const setPlaylistLookup = f => { plLookup = f }
const PAL = ['#2d4a3e', '#4a3a2d', '#2d3f5a', '#4b3a8c', '#5a2d3f', '#3f5a2d', '#2d5a5a', '#5a4a2d']
const XML = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const esc = x => String(x).replace(/[&<>"]/g, c => XML[c])
function lines(title) {
  const out = []; let cur = ''
  for (let w of String(title).trim().split(/\s+/)) {
    while (w.length > 18) { if (cur) { out.push(cur); cur = '' } out.push(w.slice(0, 18)); w = w.slice(18) }
    if (!cur) cur = w; else if ((cur + ' ' + w).length <= 14) cur += ' ' + w; else { out.push(cur); cur = w }
  }
  if (cur) out.push(cur)
  return out.length > 4 ? [...out.slice(0, 3), out[3].slice(0, 10) + '…'] : out
}
// Flaches Cover: Vollfläche, Titel groß unten links
function plSvg(id, title) {
  const ln = lines(title || 'Playlist'); const longest = Math.max(...ln.map(l => l.length), 1)
  const fs = Math.max(28, Math.min(76, Math.floor(430 / (longest * 0.62)))), lh = fs * 1.12
  const bg = PAL[parseInt(crypto.createHash('md5').update(id).digest('hex').slice(0, 4), 16) % PAL.length]
  const y0 = 512 - 44 - (ln.length - 1) * lh
  const t = ln.map((l, i) => `<text x="40" y="${(y0 + i * lh).toFixed(1)}" font-size="${fs}">${esc(l)}</text>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><rect width="512" height="512" fill="${bg}"/><g fill="#fff" font-family="Inter, Cantarell, sans-serif" font-weight="800" letter-spacing="-1">${t}</g></svg>`
}
const IMG_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }
const plCache = new Map()
async function plResponse(id) { // id = plc:<playlistId>:<version>
  const rest = id.slice(4), plid = rest.slice(0, rest.lastIndexOf(':'))
  const info = plLookup(plid) || {}
  const hdr = ct => ({ 'Content-Type': ct, 'Cache-Control': 'max-age=604800', 'Access-Control-Allow-Origin': '*' })
  if (info.file && fs.existsSync(info.file)) return new Response(fs.readFileSync(info.file), { headers: hdr(IMG_MIME[path.extname(info.file).toLowerCase()] || 'image/jpeg') })
  if (plCache.has(id)) return new Response(plCache.get(id), { headers: hdr('image/svg+xml') })
  const imgs = []
  for (const c of info.covers || []) {
    try { const r = await get(c, 300); if (r) imgs.push({ b64: fs.readFileSync(r.file).toString('base64'), type: r.type }) } catch { /* Cover fehlt */ }
    if (imgs.length >= 4) break
  }
  const im = (i, x, y, w) => `<image href="data:${i.type};base64,${i.b64}" x="${x}" y="${y}" width="${w}" height="${w}" preserveAspectRatio="xMidYMid slice"/>`
  let svg
  if (imgs.length >= 4) svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">${im(imgs[0], 0, 0, 256)}${im(imgs[1], 256, 0, 256)}${im(imgs[2], 0, 256, 256)}${im(imgs[3], 256, 256, 256)}</svg>`
  else if (imgs.length) svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">${im(imgs[0], 0, 0, 512)}</svg>`
  else svg = plSvg(plid, info.title)
  if (plCache.size > 60) plCache.delete(plCache.keys().next().value)
  if (imgs.length) plCache.set(id, svg)
  return new Response(svg, { headers: hdr('image/svg+xml') })
}

async function handle(u) {
  const id = decodeURIComponent(u.pathname.slice(1))
  if (id.startsWith('plc:')) return await plResponse(id)
  const r = await get(id, parseInt(u.searchParams.get('w') || '300', 10))
  if (!r) return new Response('', { status: 404, headers: { 'Cache-Control': 'max-age=60' } })
  return new Response(fs.readFileSync(r.file), { headers: { 'Content-Type': r.type, 'Cache-Control': 'max-age=604800', 'Access-Control-Allow-Origin': '*' } })
}

module.exports = { get, handle, setAlbumLookup, setPlaylistLookup, stats }

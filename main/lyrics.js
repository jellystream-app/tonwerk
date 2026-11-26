// Lyrics via lrclib.net (synchronisiert wenn vorhanden), Dateicache ~/.cache/tonwerk/lyrics
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const DIR = path.join(os.homedir(), '.cache', 'tonwerk', 'lyrics')
fs.mkdirSync(DIR, { recursive: true })
const H = { 'User-Agent': 'Tonwerk/1.0 (https://github.com/tonwerk)' }

const clean = s => (s || '')
  .replace(/\s*[([][^)\]]*(remaster|remix|live|version|edit|mono|stereo|deluxe|bonus|explicit|radio|single|feat|ft\.)[^)\]]*[)\]]/gi, '')
  .replace(/\s+-\s+(\d{4}\s+)?(remaster(ed)?|live|single version|radio edit|mono|stereo).*$/i, '')
  .replace(/\s+/g, ' ').trim()
const norm = s => clean(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

async function jget(url) {
  const r = await fetch(url, { headers: H, signal: AbortSignal.timeout(12000) })
  return r.ok ? r.json() : null
}
function pick(list, t) {
  const dur = Number(t.duration) || 0, ti = norm(t.title), ar = norm((t.artist || '').split(',')[0])
  const scored = (list || []).map(x => {
    let sc = 0
    if (norm(x.trackName) === ti) sc += 4; else if (norm(x.trackName).includes(ti) || ti.includes(norm(x.trackName))) sc += 1
    if (norm(x.artistName).includes(ar) || ar.includes(norm(x.artistName))) sc += 3
    if (dur && x.duration) { const d = Math.abs(x.duration - dur); if (d <= 3) sc += 4; else if (d <= 8) sc += 1; else sc -= 4 }
    if (t.album && norm(x.albumName) === norm(t.album)) sc += 1
    if (x.syncedLyrics) sc += 2
    return { x, sc }
  }).sort((a, b) => b.sc - a.sc)
  return scored[0] && scored[0].sc >= 5 ? scored[0].x : null
}
async function find(t) {
  const artist = (t.artist || '').split(',')[0]
  const title = clean(t.title)
  const dur = Math.round(Number(t.duration) || 0)
  try {
    const j = await jget('https://lrclib.net/api/get?' + new URLSearchParams({ track_name: title, artist_name: artist, album_name: t.album || '', duration: String(dur || '') }))
    if (j && (!dur || !j.duration || Math.abs(j.duration - dur) <= 3) && (j.syncedLyrics || j.plainLyrics)) return j
  } catch { /* weiter */ }
  for (const p of [{ track_name: title, artist_name: artist }, { q: `${artist} ${title}` }, { q: title }]) {
    try { const j = pick(await jget('https://lrclib.net/api/search?' + new URLSearchParams(p)), t); if (j) return j } catch { /* weiter */ }
  }
  return null
}
function parse(s) {
  const out = []
  for (const l of s.split('\n')) {
    const stamps = [...l.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]
    if (!stamps.length) continue
    const text = l.replace(/\[[^\]]*\]/g, '').replace(/<[^>]*>/g, '').trim()
    for (const m of stamps) out.push({ t: Number(m[1]) * 60 + Number(m[2]), s: text })
  }
  return out.sort((a, b) => a.t - b.t)
}
async function get(t) {
  const f = path.join(DIR, crypto.createHash('sha1').update(String(t.id)).digest('hex') + '.json')
  try { const c = JSON.parse(fs.readFileSync(f, 'utf8')); if (c.found || Date.now() - c.ts < 864e5) return c } catch { /* kein Cache */ }
  let j = null
  try { j = await find(t) } catch { j = null }
  const out = j ? { synced: j.syncedLyrics ? parse(j.syncedLyrics) : [], plain: j.plainLyrics || '' } : { synced: [], plain: '' }
  // Treffer dauerhaft, Leere nur 1 Tag
  { try { fs.writeFileSync(f, JSON.stringify({ ...out, ts: Date.now(), found: !!j })) } catch { /* egal */ } }
  return out
}
module.exports = { get, parse, clean }

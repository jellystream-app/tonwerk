// Spotify-Import: reine Hilfen (Normalisierung, Abgleich Bibliothek/YouTube, Datei-Parser). Kein Electron, einzeln testbar.
const fs = require('fs')
const path = require('path')

const strip = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const NOISE = /(feat|ft\.|remaster|version|live|edit|mono|stereo|deluxe|bonus|from |radio|single)/
// Titel: Zusätze wie "- Remastered 2011", "(feat. X)" entfernen. Echte Namensteile wie "(Part II)" bleiben erhalten.
const nt = s => strip(s)
  .replace(/\s[-–]\s.*(remaster|version|mono|stereo|live|edit|mix|from).*$/, '')
  .replace(/[(\[]([^)\]]*)[)\]]/g, (m, x) => (NOISE.test(x) ? ' ' : ' ' + x + ' '))
  .replace(/\b(feat|ft)\.?\s.*$/, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const na = s => strip(s).replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const key = it => nt(it.t) + '|' + na(it.a)

function mk(t, a, al, d, isrc) { return { t: String(t || '').trim(), a: String(a || '').trim(), al: String(al || '').trim(), d: Math.round(Number(d) || 0), st: 'new', ...(isrc ? { i: isrc } : {}) } }

// Bibliotheksindex: normalisierter Titel -> Titel
function buildIdx(tracks) {
  const m = new Map()
  for (const t of tracks) { const k = nt(t.title); if (!k) continue; const l = m.get(k); l ? l.push(t) : m.set(k, [t]) }
  return m
}
// bester Treffer in der Bibliothek (Titel + erster Künstler; bei mehreren Kandidaten Album und Dauer als Tiebreaker)
function find(idx, it) {
  const c = idx.get(nt(it.t)); const a = na(it.a)
  if (!c || !a) return null
  const hits = c.filter(t => (na(t.artist) + ' ' + na(t.albumArtist)).includes(a))
  if (!hits.length) return null
  const sc = t => (it.al && na(t.album) === na(it.al) ? 2 : 0) - (it.d && t.duration ? Math.min(1, Math.abs(it.d - t.duration) / 30) : 0)
  return hits.sort((x, y) => sc(y) - sc(x))[0]
}

// YouTube-Kandidat bewerten (0 = unbrauchbar). Titel und Künstler müssen passen, Dauer entscheidet bei Gleichstand.
function score(it, c) {
  const tt = nt(c.title), t = nt(it.t); let s = 0
  if (tt === t) s += 3; else if (tt && t && (tt.includes(t) || t.includes(tt))) s += 1.5; else return 0
  if (!na((c.artist || '') + ' ' + (c.albumArtist || '')).includes(na(it.a))) return 0
  s += 2
  if (it.d && c.duration) { const df = Math.abs(it.d - c.duration); s += df <= 3 ? 2 : df <= 8 ? 1 : df > 30 ? -2.5 : 0 }
  if (/\b(live|remix|karaoke|cover|instrumental|sped up|slowed)\b/.test(strip(c.title)) && !/\b(live|remix|karaoke|cover|instrumental|sped up|slowed)\b/.test(strip(it.t))) s -= 2
  return s
}
const bestYt = (it, cands) => { let b = null, bs = 0; for (const c of cands) { const s = score(it, c); if (s > bs) { bs = s; b = c } } return bs >= 4.5 ? b : null }

// ---------- Dateien ----------
function csv(text) {
  const rows = []; let row = [], f = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++ } else q = false } else f += c }
    else if (c === '"') q = true
    else if (c === ',') { row.push(f); f = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.length > 1 || row[0]) rows.push(row); row = [] }
    else f += c
  }
  if (f || row.length) { row.push(f); rows.push(row) }
  return rows
}
const FAV_NAMES = /^(liked[ _-]*songs?|lieblingssongs?|lieblingstitel|meine lieblingssongs|favorites?|your library|saved[ _-]*tracks?)$/i

function parseCsv(file) {
  const rows = csv(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); if (rows.length < 2) return []
  const h = rows[0].map(x => x.trim().toLowerCase()); const ix = (...n) => h.findIndex(x => n.includes(x))
  const iT = ix('track name', 'track', 'title', 'name'), iA = ix('artist name(s)', 'artist name', 'artist', 'artists'), iAl = ix('album name', 'album'), iD = ix('duration (ms)', 'duration_ms'), iI = ix('isrc')
  if (iT < 0 || iA < 0) throw new Error(`${path.basename(file)}: keine Spalten „Track Name“ und „Artist Name(s)“ gefunden (Exportify-CSV erwartet)`)
  return rows.slice(1).map(r => mk(r[iT], String(r[iA] || '').split(/[;,]/)[0], iAl >= 0 ? r[iAl] : '', iD >= 0 ? Number(r[iD]) / 1000 : 0, iI >= 0 ? r[iI] : '')).filter(x => x.t && x.a)
}

// Dateien (CSV von Exportify, Spotify-Datenexport JSON) -> { favs, playlists }
function parseFiles(files) {
  const out = { favs: [], playlists: [] }
  for (const f of files) {
    const ext = path.extname(f).toLowerCase(), base = path.basename(f, path.extname(f))
    if (ext === '.csv') {
      const items = parseCsv(f)
      FAV_NAMES.test(base.trim()) ? out.favs.push(...items) : out.playlists.push({ name: base.replace(/_/g, ' ').trim(), items })
    } else if (ext === '.json') {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'))
      if (Array.isArray(j.tracks)) out.favs.push(...j.tracks.map(x => mk(x.track, x.artist, x.album)).filter(x => x.t && x.a)) // YourLibrary.json
      if (Array.isArray(j.playlists)) for (const p of j.playlists) // Playlist1.json
        out.playlists.push({ name: p.name, items: (p.items || []).map(x => x.track ? mk(x.track.trackName, x.track.artistName, x.track.albumName) : null).filter(x => x && x.t && x.a) })
      if (!Array.isArray(j.tracks) && !Array.isArray(j.playlists)) throw new Error(`${path.basename(f)}: unbekanntes JSON-Format (erwartet YourLibrary.json oder Playlist1.json)`)
    } else throw new Error(`${path.basename(f)}: Dateityp nicht unterstützt (CSV oder JSON)`)
  }
  out.playlists = out.playlists.filter(p => p.name && p.items.length)
  return out
}

module.exports = { nt, na, key, mk, buildIdx, find, score, bestYt, csv, parseFiles }

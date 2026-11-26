// Smart-Playlists: Regeln statt fester Titel. Werden bei jedem Öffnen frisch ausgewertet (Bibliothek, Favoriten, Hörverlauf), nichts wird kopiert.
// Regel = { all: bool (UND/ODER), conds: [{f, op, v}], sort, limit }
const DAY = 86400000

// Hörverlauf pro Titel aus den Events (letzter Abschluss, Skip-Quote)
function history(events) {
  const h = new Map()
  for (const e of events) {
    const x = h.get(e.tid) || { last: 0, skips: 0, completes: 0 }
    if (e.type === 'complete') { x.completes++; x.last = Math.max(x.last, e.ts) }
    else if (e.type === 'skip') x.skips++
    h.set(e.tid, x)
  }
  return h
}

// Feld -> Wert des Titels. Zeiten in "Tage seit", damit Regeln lesbar bleiben.
function fieldOf(t, f, ctx) {
  const hs = ctx.hist.get(t.id) || { last: 0, skips: 0, completes: 0 }
  switch (f) {
    case 'fav': return ctx.favs.has(t.id) || !!t.fav
    case 'plays': return t.plays || 0
    case 'skips': return hs.skips
    case 'daysSincePlayed': { const last = Math.max(hs.last, t.lastPlayed ? Date.parse(t.lastPlayed) : 0); return last ? (ctx.now - last) / DAY : 99999 } // nie gehört = sehr lange her
    case 'daysSinceAdded': return t.created ? (ctx.now - Date.parse(t.created)) / DAY : 99999
    case 'genre': return (t.genres || []).map(g => g.toLowerCase())
    case 'artist': return ((t.albumArtist || '') + ' ' + (t.artist || '')).toLowerCase()
    case 'album': return (t.album || '').toLowerCase()
    case 'year': return t.year || 0
    case 'duration': return t.duration || 0
    case 'source': return t.src
    default: return null
  }
}

function test(t, c, ctx) {
  const x = fieldOf(t, c.f, ctx); const v = c.v
  switch (c.op) {
    case 'is': return c.f === 'fav' ? x === !!v : x === v
    case 'gt': return typeof x === 'number' && x > Number(v)
    case 'lt': return typeof x === 'number' && x < Number(v)
    case 'eq': return x === Number(v)
    case 'has': return Array.isArray(x) ? x.some(g => g.includes(String(v).toLowerCase())) : String(x).includes(String(v).toLowerCase())
    case 'not': return Array.isArray(x) ? !x.some(g => g.includes(String(v).toLowerCase())) : !String(x).includes(String(v).toLowerCase())
    default: return false
  }
}

const SORTS = {
  zufall: null,
  neu: (a, b) => (b.created || '').localeCompare(a.created || ''),
  plays: (a, b) => (b.plays || 0) - (a.plays || 0),
  az: (a, b) => a.title.localeCompare(b.title, 'de'),
  jahr: (a, b) => (b.year || 0) - (a.year || 0),
}
// deterministischer Zufall pro Tag, damit die Reihenfolge beim Öffnen nicht springt
function seeded(seed) { let s = 0; for (const c of String(seed)) s = (s * 31 + c.charCodeAt(0)) >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 } }

function evaluate(rule, tracks, events, favs, now = Date.now()) {
  const ctx = { hist: history(events), favs: new Set(favs), now }
  const conds = (rule.conds || []).filter(c => c && c.f)
  let out = tracks.filter(t => (rule.all === false ? conds.some(c => test(t, c, ctx)) : conds.every(c => test(t, c, ctx))))
  if (!conds.length) out = []
  const s = rule.sort || 'zufall'
  if (SORTS[s]) out = out.slice().sort(SORTS[s])
  else { const r = seeded(new Date(now).toISOString().slice(0, 10) + (rule.id || '')); out = out.map(t => [r(), t]).sort((a, b) => a[0] - b[0]).map(x => x[1]) }
  return rule.limit > 0 ? out.slice(0, rule.limit) : out
}

const PRESETS = [
  { title: 'Wiederentdecken', all: true, conds: [{ f: 'fav', op: 'is', v: true }, { f: 'daysSincePlayed', op: 'gt', v: 90 }], sort: 'zufall', limit: 50 },
  { title: 'Ungehörte Schätze', all: true, conds: [{ f: 'plays', op: 'eq', v: 0 }, { f: 'daysSinceAdded', op: 'gt', v: 14 }], sort: 'zufall', limit: 50 },
  { title: 'Neu hinzugefügt', all: true, conds: [{ f: 'daysSinceAdded', op: 'lt', v: 30 }], sort: 'neu', limit: 100 },
  { title: 'Dauerbrenner', all: true, conds: [{ f: 'plays', op: 'gt', v: 2 }], sort: 'plays', limit: 50 },
  { title: 'Ohne Skip', all: true, conds: [{ f: 'fav', op: 'is', v: true }, { f: 'skips', op: 'eq', v: 0 }], sort: 'zufall', limit: 50 },
  { title: 'Kurz und knackig', all: true, conds: [{ f: 'duration', op: 'lt', v: 180 }, { f: 'duration', op: 'gt', v: 30 }], sort: 'zufall', limit: 50 },
]

module.exports = { evaluate, PRESETS, history }

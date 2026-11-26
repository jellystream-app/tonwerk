// Empfehlungs-Engine: Inhaltsähnlichkeit (Künstler/Genre/Jahrzehnt, IDF-gewichtet),
// Profil aus Likes/Playcounts/Events mit Zeitverfall, 70/30 Vertraut/Entdeckung.

const HALF_LIFE_DAYS = 45
const DAY = 86400000

function feats(t) {
  const f = new Map()
  const add = (k, w) => f.set(k, (f.get(k) || 0) + w)
  const a = (t.albumArtist || t.artist || '').toLowerCase()
  if (a) add('a:' + a, 3)
  for (const g of t.genres || []) add('g:' + g.toLowerCase(), 1)
  if (t.year) add('d:' + Math.floor(t.year / 10), 0.6)
  return f
}

// Index pro tracks-Array gecacht (die Bibliothek wird bei Aktualisierung als neues Array ersetzt, der Cache erneuert sich damit von selbst)
const idxCache = new WeakMap()
function buildIndex(tracks) {
  const hit = idxCache.get(tracks); if (hit) return hit
  const df = new Map(), vecs = new Map(), byId = new Map(), post = new Map()
  for (const t of tracks) {
    const f = feats(t)
    vecs.set(t.id, f); byId.set(t.id, t)
    for (const k of f.keys()) { df.set(k, (df.get(k) || 0) + 1); const l = post.get(k); l ? l.push(t.id) : post.set(k, [t.id]) }
  }
  const n = tracks.length
  const idfMap = new Map(); for (const [k, c] of df) idfMap.set(k, Math.log(1 + n / c))
  const idf = k => idfMap.get(k) ?? Math.log(1 + n)
  const norm = new Map()
  for (const [id, f] of vecs) {
    let s = 0
    for (const [k, w] of f) s += (w * idf(k)) ** 2
    norm.set(id, Math.sqrt(s) || 1)
  }
  const idx = { vecs, idf, norm, tracks, byId, post }
  idxCache.set(tracks, idx)
  return idx
}

// signals: Map(trackId -> {w, ts}) positive Gewichte (Likes, Plays), negative für Skips
function profile(idx, signals, now = Date.now()) {
  const p = new Map()
  for (const [id, s] of signals) {
    const f = idx.vecs.get(id)
    if (!f) continue
    const decay = Math.pow(0.5, Math.max(0, now - (s.ts || now)) / DAY / HALF_LIFE_DAYS)
    for (const [k, w] of f) p.set(k, (p.get(k) || 0) + s.w * decay * w * idx.idf(k))
  }
  return p
}

function score(idx, prof, t) {
  const f = idx.vecs.get(t.id)
  if (!f) return 0
  let dot = 0
  for (const [k, w] of f) { const pv = prof.get(k); if (pv) dot += pv * w * idx.idf(k) }
  return dot / idx.norm.get(t.id)
}

function rank(idx, prof, exclude = new Set(), limit = Infinity) {
  const cand = new Set()
  for (const [k, v] of prof) if (v) { const l = idx.post.get(k); if (l) for (const id of l) cand.add(id) }
  const out = []
  for (const id of cand) { if (exclude.has(id)) continue; const t = idx.byId.get(id); out.push({ t, s: score(idx, prof, t) }) }
  // stabil wie zuvor: gleiche Scores behalten die Bibliotheksreihenfolge (Titel ohne Treffer folgen mit Score 0 am Ende)
  const pos = idx.pos || (idx.pos = new Map(idx.tracks.map((t, i) => [t.id, i])))
  out.sort((a, b) => b.s - a.s || pos.get(a.t.id) - pos.get(b.t.id))
  if (out.length < Math.min(limit, idx.tracks.length - exclude.size)) { for (const t of idx.tracks) if (!cand.has(t.id) && !exclude.has(t.id)) { out.push({ t, s: 0 }); if (out.length >= limit) break } }
  return out.length > limit ? out.slice(0, limit) : out
}

// Aus Likes/Plays/Events Signale bauen
function signalsFrom(tracks, likedIds, events, now = Date.now()) {
  const sig = new Map()
  const put = (id, w, ts) => { const c = sig.get(id); if (c) { c.w += w; c.ts = Math.max(c.ts, ts) } else sig.set(id, { w, ts }) }
  for (const t of tracks) {
    if (t.fav) put(t.id, 3, now - 30 * DAY)
    if (t.plays) put(t.id, Math.min(t.plays, 5) * 0.5, now - 60 * DAY)
  }
  for (const id of likedIds) put(id, 2, now - 30 * DAY)
  for (const e of events) {
    if (e.type === 'skip' || (e.dur && e.pos < 30 && e.pos / e.dur < 0.5)) put(e.tid, -1.5, e.ts)
    else if (e.type === 'complete') put(e.tid, 1, e.ts)
    else if (e.type === 'like') put(e.tid, 3, e.ts)
  }
  for (const [id, s] of sig) if (s.w <= 0) sig.set(id, { w: s.w, ts: s.ts })
  return sig
}

function seeded(seed) {
  let s = 0
  for (const c of String(seed)) s = (s * 31 + c.charCodeAt(0)) >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}
function shuffle(a, rnd) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }

// Erklärung "Weil du X hörst": gemeinsamstes Merkmal mit dem stärksten Signal
const sigPost = new WeakMap() // signals-Map -> Merkmal -> [Signal-IDs]
function why(idx, signals, t) {
  const f = idx.vecs.get(t.id); if (!f) return ''
  let sp = sigPost.get(signals)
  if (!sp) { sp = new Map(); for (const [id, s] of signals) { if (s.w <= 0) continue; const g = idx.vecs.get(id); if (!g) continue; for (const k of g.keys()) { const l = sp.get(k); l ? l.push(id) : sp.set(k, [id]) } } sigPost.set(signals, sp) }
  const cand = new Set(); for (const k of f.keys()) { const l = sp.get(k); if (l) for (const id of l) cand.add(id) }
  let best = null
  for (const id of signals.keys()) { // Reihenfolge der Signal-Map beibehalten (gleiche Gewinner bei Gleichstand wie früher)
    if (!cand.has(id) || id === t.id) continue
    const s = signals.get(id), g = idx.vecs.get(id)
    let sim = 0
    for (const [k, w] of f) if (g.has(k)) sim += w * idx.idf(k)
    sim *= s.w
    if (!best || sim > best.sim) best = { sim, id }
  }
  if (!best) return ''
  const src = idx.byId.get(best.id)
  if (!src) return ''
  const sameArtist = (src.albumArtist || src.artist) === (t.albumArtist || t.artist)
  return sameArtist ? `Weil du ${src.albumArtist || src.artist} hörst` : `Weil du „${src.title}“ von ${src.artist} hörst`
}

// Täglicher Mix: Cluster nach Hauptgenre der Likes, 70 % vertraut, 30 % Entdeckung
function dailyMixes(tracks, signals, day, count = 6, size = 50) {
  const idx = buildIndex(tracks)
  const byId = new Map(tracks.map(t => [t.id, t]))
  const liked = [...signals].filter(([, s]) => s.w > 0).map(([id]) => byId.get(id)).filter(Boolean)
  const gcount = new Map()
  for (const t of liked) for (const g of (t.genres || []).slice(0, 2)) gcount.set(g, (gcount.get(g) || 0) + 1)
  // Cluster: jedem Like sein häufigstes Genre zuordnen
  const clusters = new Map()
  for (const t of liked) {
    const g = (t.genres || []).slice().sort((a, b) => (gcount.get(b) || 0) - (gcount.get(a) || 0))[0] || (t.albumArtist || 'Mix')
    if (!clusters.has(g)) clusters.set(g, [])
    clusters.get(g).push(t)
  }
  const top = [...clusters].sort((a, b) => b[1].length - a[1].length).slice(0, count)
  const rnd = seeded('mix' + day)
  const used = new Set()
  return top.map(([name, seed], i) => {
    const sub = new Map()
    for (const t of seed) sub.set(t.id, { w: 1, ts: Date.now() })
    const prof = profile(idx, sub)
    const ranked = rank(idx, prof, new Set(liked.map(t => t.id)), 120)
    const nFam = Math.round(size * 0.7)
    const fam = shuffle(seed, rnd).filter(t => !used.has(t.id)).slice(0, nFam)
    const disc = shuffle(ranked.slice(0, 120).map(r => r.t), rnd).filter(t => !used.has(t.id)).slice(0, size - fam.length)
    const all = shuffle([...fam, ...disc], rnd)
    all.forEach(t => used.add(t.id))
    const artists = [...new Set(seed.map(t => t.albumArtist || t.artist))].slice(0, 3).join(', ')
    return { id: 'mix' + (i + 1), title: `Täglicher Mix ${i + 1}`, sub: `${name} · ${artists}`, tracks: all, famCount: fam.length, discCount: disc.length }
  })
}

// ---- Echte Jellyfin-Historie: Playcount (log), zuletzt gespielt (Zeitverfall), Favoriten ----
// items = rohe Jellyfin-Items mit UserData (PlayCount, IsFavorite, LastPlayedDate)
function historySignals(items, now = Date.now()) {
  const sig = new Map()
  for (const i of items || []) {
    const u = i.UserData || {}
    const id = 'jf:' + i.Id
    const ts = u.LastPlayedDate ? Date.parse(u.LastPlayedDate) : now - 90 * DAY
    let w = 0
    if (u.PlayCount) w += Math.min(3, Math.log2(1 + u.PlayCount) * 0.9)
    if (u.IsFavorite) w += 3
    if (w > 0) sig.set(id, { w, ts })
  }
  return sig
}
// Historie und eigene Events (Skip < 30 s negativ) zusammenführen
function mergeSignals(base, extra) {
  const out = new Map(base)
  for (const [id, s] of extra) { const c = out.get(id); if (c) out.set(id, { w: c.w + s.w, ts: Math.max(c.ts, s.ts) }); else out.set(id, s) }
  return out
}
function historyStats(items) {
  const played = (items || []).filter(i => i.UserData && i.UserData.PlayCount > 0)
  return { total: (items || []).length, played: played.length, plays: played.reduce((a, i) => a + i.UserData.PlayCount, 0),
    fav: (items || []).filter(i => i.UserData && i.UserData.IsFavorite).length,
    enough: played.length >= 30 }
}

// Entdeckungen der Woche (YouTube): Radios der stärksten Signale, Titel die in mehreren Radios vorkommen zuerst.
// yt = {radio(vid)}, seedsYt = YouTube-Titel (src 'yt') aus Likes/Verlauf; isDup(t) = Dublettenprüfung gegen Bibliothek
async function weeklyDiscoveries(yt, seeds, isDup, day, n = 25) {
  const rnd = seeded('wk' + day)
  const picks = shuffle(seeds, rnd).slice(0, 6)
  const hits = new Map()
  for (const sd of picks) {
    let list = []; try { list = await yt.radio(sd.rawId) } catch { continue }
    for (const t of list) {
      if (!t.rawId || t.rawId === sd.rawId || isDup(t)) continue
      const h = hits.get(t.id) || { t, n: 0, from: sd }
      h.n++; hits.set(t.id, h)
    }
  }
  return [...hits.values()].sort((a, b) => b.n - a.n || rnd() - 0.5).slice(0, n)
    .map(h => ({ ...h.t, why: `Weil du „${h.from.title}“ von ${h.from.artist} hörst` }))
}

// Autoplay-Nachfolger: nächster Titel passend zur laufenden Warteschlange (Profil aus den letzten 5), ohne Wiederholung
function autoplayNext(tracks, recentIds, signals) {
  const idx = buildIndex(tracks)
  const sub = new Map()
  recentIds.slice(0, 5).forEach((id, i) => sub.set(id, { w: 3 - i * 0.4, ts: Date.now() }))
  const prof = profile(idx, mergeSignals(sub, new Map([...signals].filter(([, s]) => s.w < 0))))
  const r = rank(idx, prof, new Set(recentIds.slice(0, 30)), 10)
  const rnd = seeded('ap' + recentIds[0] + Date.now())
  return shuffle(r.slice(0, 10).map(x => x.t), rnd)[0] || null
}

module.exports = { historySignals, mergeSignals, historyStats, weeklyDiscoveries, autoplayNext, buildIndex, profile, score, rank, signalsFrom, dailyMixes, why, seeded, shuffle }

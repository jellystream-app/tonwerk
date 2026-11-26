// Spotify-Import: Dateien -> Abgleich mit Jellyfin -> fehlende Titel über YouTube in die Download-Pipeline -> Playlists + Favoriten anlegen.
// Der Job liegt in kv ('spimport'), überlebt Neustarts und wird nach jedem fertigen Download weitergeführt.
const m = require('./spmatch')

module.exports = function create({ store, jf, yt, dl, lpl, getLib, refreshLib, emit }) {
  const KEY = 'spimport'
  let job = store.kv(KEY, null)
  let busy = false, finTimer = null
  const save = () => { store.setKv(KEY, job); emit('spimport', summary()) }

  const items = () => (job ? [...job.favs, ...job.playlists.flatMap(p => p.items)] : [])
  function summary() {
    if (!job) return null
    const all = items(), c = { lib: 0, yt: 0, queued: 0, done: 0, none: 0, new: 0 }
    for (const i of all) c[i.st] = (c[i.st] || 0) + 1
    return {
      id: job.id, phase: job.phase, busy, download: job.opts.download, msg: job.msg || '',
      total: all.length, unique: new Set(all.map(m.key)).size, ...c,
      favs: { total: job.favs.length, done: job.favs.filter(i => i.fav).length },
      playlists: job.playlists.map(p => ({ name: p.name, total: p.items.length, inPl: p.items.filter(i => i.added || (p.localId && i.ytT)).length, yt: p.items.filter(i => i.st === 'yt').length, missing: p.items.filter(i => i.st === 'queued' || i.st === 'new').length, none: p.items.filter(i => i.st === 'none').length, plId: p.plId || p.localId || '' })),
      unmatched: all.filter(i => i.st === 'none').slice(0, 200).map(i => `${i.a} – ${i.t}`),
    }
  }

  // Dateien einlesen und gegen die Bibliothek abgleichen (noch keine Änderungen an Jellyfin)
  async function analyze(files, opts = {}) {
    const p = m.parseFiles(files)
    if (!p.favs.length && !p.playlists.length) throw new Error('In den Dateien wurden keine Titel gefunden')
    job = { id: Date.now().toString(36), phase: 'vorschau', opts: { download: opts.download === true }, favs: dedupe(p.favs), playlists: p.playlists.map(x => ({ name: x.name, items: x.items })), msg: '' }
    matchLib()
    save(); return summary()
  }
  const dedupe = a => { const s = new Set(); return a.filter(i => { const k = m.key(i); return s.has(k) ? false : (s.add(k), true) }) }

  function matchLib() {
    const idx = m.buildIdx(getLib().tracks)
    for (const i of items()) {
      if (i.st === 'lib' || i.st === 'done') continue
      const t = m.find(idx, i)
      if (t) { i.st = i.st === 'queued' || i.st === 'yt' ? 'done' : 'lib'; i.jf = t.id }
    }
  }

  // Start: fehlende Titel auf YouTube suchen und in die Download-Warteschlange legen, dann anwenden
  async function start(opts = {}) {
    if (!job || busy) return summary()
    if (opts.download !== undefined) job.opts.download = !!opts.download
    busy = true; job.phase = 'läuft'; save()
    try {
      matchLib()
      await queueMissing()
      await apply()
      job.phase = items().some(i => i.st === 'queued') ? 'wartet auf Downloads' : 'fertig'
      job.msg = ''
    } catch (e) { job.phase = 'Fehler'; job.msg = String(e.message || e).slice(0, 200) }
    busy = false; save()
    return summary()
  }

  async function queueMissing() {
    const todo = new Map() // key -> [items]
    for (const i of items()) if (i.st === 'new') { const k = m.key(i); todo.has(k) ? todo.get(k).push(i) : todo.set(k, [i]) }
    const keys = [...todo.keys()]; let n = 0
    const worker = async () => {
      while (keys.length) {
        const k = keys.shift(), group = todo.get(k), it = group[0]
        job.msg = `Suche auf YouTube … ${++n}/${n + keys.length}`; if (n % 5 === 0) save()
        let hit = null
        try { hit = m.bestYt(it, await yt.search(`${it.t} ${it.a}`)) } catch { /* Netz: später erneut */ }
        if (!hit) { group.forEach(x => { x.st = 'none' }); continue }
        let queued = false
        if (job.opts.download) { const r = await dl.enqueue(hit, getLib().tracks); queued = !!(r.ok || /läuft bereits/.test(r.reason || '')) }
        group.forEach(x => { x.st = queued ? 'queued' : 'yt'; x.yt = hit.id; x.ytT = hit }) // ohne Download: Titel bleibt per YouTube-Stream abspielbar
      }
    }
    await Promise.all([worker(), worker(), worker()])
  }

  // Favoriten setzen und Playlists anlegen. Jellyfin-Titel gehen in Jellyfin-Playlists/-Favoriten,
  // YouTube-Titel zusätzlich in eine gemischte Tonwerk-Playlist (gleiche Reihenfolge wie bei Spotify) bzw. in die lokalen Favoriten.
  async function apply() {
    const lib = getLib()
    const favs = new Set(store.kv('favs', [])); let ytFavs = store.kv('favTracks', [])
    for (const i of job.favs) {
      if (i.jf && !i.favJf) {
        try { await jf.setFav(i.jf.slice(3), true); favs.add(i.jf); const t = lib.tracks.find(x => x.id === i.jf); if (t) t.fav = true; i.favJf = true; i.fav = true } catch (e) { job.msg = 'Favorit: ' + e.message }
      } else if (!i.jf && i.ytT && !i.fav) {
        favs.add(i.ytT.id); ytFavs = [...ytFavs.filter(x => x.id !== i.ytT.id), i.ytT]; i.fav = true
      }
    }
    store.setKv('favs', [...favs]); store.setKv('favTracks', ytFavs)
    const tm = new Map(lib.tracks.map(t => [t.id, t]))
    for (const [pi, p] of job.playlists.entries()) {
      await applyJf(p, lib)
      // gemischte Playlist nur, wenn YouTube-Titel dabei sind (sonst reicht die Jellyfin-Playlist)
      if (p.items.some(i => !i.jf && i.ytT) || p.localId) {
        p.localId = p.localId || `tw:${job.id}${pi}`
        const seen = new Set(), its = []
        for (const i of p.items) {
          if (!i.jf && !i.ytT) continue
          const k = m.key(i); if (seen.has(k)) continue; seen.add(k)
          its.push({ jf: i.jf || '', t: i.t, a: i.a, yt: i.jf ? null : i.ytT })
        }
        const first = its[0] && ((its[0].jf && tm.get(its[0].jf) && tm.get(its[0].jf).cover) || (its[0].yt && its[0].yt.coverUrl ? 'url:' + encodeURIComponent(its[0].yt.coverUrl) : ''))
        lpl.upsert({ id: p.localId, title: p.name, jfId: p.plId || '', cover: first || '', items: its })
      }
    }
    await refreshLib().catch(() => {})
  }

  async function applyJf(p, lib) {
    const fresh = []; const seen = new Set(p.items.filter(i => i.added).map(i => i.jf))
    for (const i of p.items) if (i.jf && !i.added && !seen.has(i.jf)) { seen.add(i.jf); fresh.push(i) }
    const dups = p.items.filter(i => i.jf && !i.added && !fresh.includes(i)) // gleicher Titel doppelt in der Playlist
    if (!fresh.length) { dups.forEach(i => { i.added = true }); return }
    const ids = fresh.map(i => i.jf.slice(3))
    try {
      if (!p.plId) {
        const ex = lib.playlists.find(x => x.title.toLowerCase() === p.name.toLowerCase())
        if (ex) { // vorhandene gleichnamige Playlist: nur ergänzen, was fehlt
          p.plId = ex.rawId
          const have = new Set((await jf.playlistTracks(ex.rawId)).map(t => t.rawId))
          const add = ids.filter(x => !have.has(x))
          for (let k = 0; k < add.length; k += 50) await jf.playlistAdd(p.plId, add.slice(k, k + 50))
        } else {
          p.plId = await jf.playlistCreate(p.name, ids.slice(0, 50))
          for (let k = 50; k < ids.length; k += 50) await jf.playlistAdd(p.plId, ids.slice(k, k + 50))
        }
      } else for (let k = 0; k < ids.length; k += 50) await jf.playlistAdd(p.plId, ids.slice(k, k + 50))
      fresh.forEach(i => { i.added = true }); dups.forEach(i => { i.added = true })
    } catch (e) { job.msg = `Playlist „${p.name}“: ${e.message}` }
  }

  // Nach Downloads: Bibliothek neu laden, neu gefundene Titel einsortieren
  async function finalize() {
    if (!job || busy || !items().some(i => i.st === 'queued')) return summary()
    busy = true; save()
    try {
      await jf.scan().catch(() => {}); await refreshLib()
      const before = items().filter(i => i.st === 'queued').length
      matchLib(); await apply()
      const left = items().filter(i => i.st === 'queued').length
      // Titel, deren Download endgültig gescheitert ist, nicht ewig als „wartet“ führen
      const st = dl.state()
      for (const i of items()) if (i.st === 'queued' && i.yt && st[i.yt] && (st[i.yt].status === 'Fehler' && !st[i.yt].retry)) i.st = 'none'
      job.phase = items().some(i => i.st === 'queued') ? 'wartet auf Downloads' : 'fertig'
      if (left < before) job.msg = ''
    } catch (e) { job.msg = String(e.message || e).slice(0, 200) }
    busy = false; save()
    return summary()
  }
  const later = (ms = 25000) => { clearTimeout(finTimer); finTimer = setTimeout(finalize, ms) }

  return {
    analyze, start, finalize, summary: () => summary(), clear: () => { job = null; store.setKv(KEY, null); emit('spimport', null); return null },
    // von index.js bei jedem Download-Status aufgerufen
    onDl(tid, s) { if (job && s.status === 'fertig' && items().some(i => i.yt === tid && i.st === 'queued')) later() },
    resume() { if (job && items().some(i => i.st === 'queued')) later(15000) },
  }
}

// Tonwerk-Playlists: Reihenfolge wie im Original, Titel aus Jellyfin ODER YouTube gemischt (Jellyfin-Playlists können keine YouTube-Titel enthalten).
// Auflösung beim Lesen: ist ein Titel inzwischen in Jellyfin, wird automatisch die Jellyfin-Version genommen.
const m = require('./spmatch')

module.exports = (store, getLib) => {
  const KEY = 'twPlaylists'
  const all = () => store.kv(KEY, [])
  const save = a => store.setKv(KEY, a)
  const get = id => all().find(p => p.id === id)
  return {
    all, get,
    remove(id) { save(all().filter(p => p.id !== id)) },
    linked: () => new Set(all().map(p => p.jfId).filter(Boolean)), // zugehörige Jellyfin-Playlists (werden in der Liste ausgeblendet)
    summaries: () => all().map(p => ({ id: p.id, rawId: p.id, title: p.title, count: p.items.length, cover: p.cover || '' })),
    upsert(p) { const a = all(); const i = a.findIndex(x => x.id === p.id); i >= 0 ? (a[i] = p) : a.push(p); save(a) },
    rename(id, title) { const a = all(); const p = a.find(x => x.id === id); if (p) { p.title = title; save(a) } },
    addTracks(id, tracks) {
      const a = all(); const p = a.find(x => x.id === id); if (!p) throw new Error('Playlist nicht gefunden')
      for (const t of tracks) p.items.push(t.src === 'yt' ? { jf: '', t: t.title, a: (t.artist || '').split(',')[0], yt: t } : { jf: t.id, t: t.title, a: (t.artist || '').split(',')[0], yt: null })
      save(a)
    },
    removeAt(id, entries) {
      const a = all(); const p = a.find(x => x.id === id); if (!p) return
      const drop = new Set(entries.map(e => Number(String(e).split('#')[1])))
      p.items = p.items.filter((_, i) => !drop.has(i)); save(a)
    },
    tracks(id) {
      const p = get(id); if (!p) return []
      const lib = getLib(); const tm = new Map(lib.tracks.map(t => [t.id, t])); const idx = m.buildIdx(lib.tracks)
      return p.items.map((it, i) => {
        const t = (it.jf && tm.get(it.jf)) || m.find(idx, { t: it.t, a: it.a, al: '', d: 0 }) || it.yt
        return t ? { ...t, plItemId: id + '#' + i } : null
      }).filter(Boolean)
    },
  }
}

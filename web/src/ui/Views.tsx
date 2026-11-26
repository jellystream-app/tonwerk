// Ansichten: Startseite, Suche, Bibliothek, Detailseiten, Downloads, rechte Panels, Einstellungen
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Track, Album, Artist, Playlist, Library, Home, Mix, Lyrics, SmartRule } from '../lib/types'
import { api, fmt } from '../lib/api'
import { usePlayer, useTime, getState, addToQueue, current, play, toggle, toggleShuffle, seek, jumpTo, removeUpNext, moveQueue, moveUpNext, clearUpNext, } from '../lib/player'
import { useDl, toast, reloadLib, rememberName, dlName } from '../lib/store'
import PlaylistActions from './PlaylistMenu'
import { Cov, VList, TrackRow, DlBtn, useMulti, multiMode, multiAll, openMenu, type CtxItem } from './bits'
import { Play, Pause, Shuffle as ShuffleI, Heart, Down, X } from './Icons'

export type Route =
  | { k: 'home' } | { k: 'search'; q: string } | { k: 'library' } | { k: 'liked' } | { k: 'downloads' } | { k: 'import' } | { k: 'settings' } | { k: 'plugins' } | { k: 'plugin'; id: string; page: string } | { k: 'setup'; only?: 'storage' } | { k: 'smart'; edit?: string }
  | { k: 'album'; a: Album } | { k: 'artist'; a: Artist } | { k: 'playlist'; p: Playlist; del?: boolean }
  | { k: 'mix'; m: Mix } | { k: 'ytalbum'; browse: string; title: string; artist: string; cover?: string }
export type Go = (r: Route) => void

const greet = () => { const h = new Date().getHours(); return h < 5 ? 'Noch wach?' : h < 11 ? 'Guten Morgen' : h < 17 ? 'Guten Tag' : h < 22 ? 'Guten Abend' : 'Gute Nacht' }

function Loading({ text = 'Lädt …' }: { text?: string }) { return <div className="empty" role="status">{text}</div> }
function ErrorBox({ e }: { e: string }) { return <div className="empty" role="alert">Fehler: {e}</div> }
function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [v, setV] = useState<{ d?: T; e?: string; busy: boolean }>({ busy: true })
  useEffect(() => {
    let live = true; setV({ busy: true })
    fn().then(d => live && setV({ d, busy: false })).catch(e => live && setV({ e: String(e.message || e), busy: false }))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return v
}

// ---------- Karten und Karussells ----------
export type Menu = () => CtxItem[]
function Card({ cover, url, title, sub, circ, onOpen, onPlay, menu, onAdd }: { cover?: string; url?: string; title: string; sub?: string; circ?: boolean; onOpen: () => void; onPlay?: () => void; menu?: Menu; onAdd?: () => void }) {
  return (
    <div className="card" onContextMenu={menu ? e => { e.preventDefault(); e.stopPropagation(); openMenu(e.clientX, e.clientY, menu()) } : undefined}>
      <button className="card-open" onClick={onOpen} aria-label={title}>
        <div className={'cv' + (circ ? ' circ' : '')}><Cov id={cover} url={url} cls="cov" w={220} name={title} artist={circ} /></div>
        <div className="t1">{title}</div><div className="t2">{sub}</div>
      </button>
      {onAdd && <button className="add" aria-label={`${title} zur Bibliothek hinzufügen`} title="Zur Bibliothek hinzufügen" onClick={e => { e.stopPropagation(); onAdd() }}>+</button>}
      {onPlay && <button className="pl" aria-label={`${title} abspielen`} title="Abspielen" onClick={onPlay}><Play s={22} /></button>}
    </div>
  )
}
function Shelf({ title, more, children }: { title: string; more?: ReactNode; children: ReactNode }) {
  return <section aria-label={title}><h2 className="sec">{title}{more && <small>{more}</small>}</h2><div className="shelf">{children}</div></section>
}
const mixCover = (m: Mix) => m.tracks[0]?.cover || ''
const playAll = (tr: Track[], shuffle = false) => { if (!tr.length) return; if (shuffle && !getState().shuffle) toggleShuffle(); play(tr, shuffle ? Math.floor(Math.random() * tr.length) : 0) }
const queueAll = (tr: Track[]) => tr.forEach(t => addToQueue(t))
const plMenu = (p: Playlist, go: Go): CtxItem[] => {
  const tracks = () => api.playlistTracks(p.id).catch(e => { toast(e.message); return [] as Track[] })
  return [
    { label: 'Abspielen', run: async () => playAll(await tracks()) }, { label: 'Zufallswiedergabe', run: async () => playAll(await tracks(), true) },
    { label: 'Zur Warteschlange hinzufügen', run: async () => { queueAll(await tracks()); toast('Zur Warteschlange hinzugefügt') } },
    { label: '', run: () => {}, sep: true },
    { label: 'Alle herunterladen', run: async () => dlTracks((await tracks()).filter(t => t.src === 'yt')) },
    { label: 'Öffnen', run: () => go({ k: 'playlist', p }) },
    ...(p.smart ? [{ label: 'Regeln bearbeiten', run: () => go({ k: 'smart', edit: p.id }) }] : []),
    { label: '', run: () => {}, sep: true },
    { label: 'Löschen', run: () => go({ k: 'playlist', p, del: true }) },
  ]
}
const albumMenu = (a: Album, go: Go): CtxItem[] => {
  const tracks = () => api.albumTracks(a.id).catch(e => { toast(e.message); return [] as Track[] })
  return [{ label: 'Abspielen', run: async () => playAll(await tracks()) }, { label: 'Zufallswiedergabe', run: async () => playAll(await tracks(), true) },
    { label: 'Zur Warteschlange hinzufügen', run: async () => { queueAll(await tracks()); toast('Zur Warteschlange hinzugefügt') } },
    { label: '', run: () => {}, sep: true }, { label: 'Öffnen', run: () => go({ k: 'album', a }) },
    { label: 'Zum Künstler', run: () => { api.library().then(l => { const x = l.artists.find(q => q.name === a.artist); if (x) go({ k: 'artist', a: x }) }).catch(() => {}) } }]
}
const artistMenu = (a: Artist, go: Go): CtxItem[] => {
  const tracks = () => api.artistTracks(a.id).catch(e => { toast(e.message); return [] as Track[] })
  return [{ label: 'Abspielen', run: async () => playAll(await tracks()) }, { label: 'Zufallswiedergabe', run: async () => playAll(await tracks(), true) },
    { label: 'Zur Warteschlange hinzufügen', run: async () => { queueAll(await tracks()); toast('Zur Warteschlange hinzugefügt') } },
    { label: '', run: () => {}, sep: true }, { label: 'Öffnen', run: () => go({ k: 'artist', a }) }]
}
const PlCard = ({ p, go }: { p: Playlist; go: Go }) => <Card cover={p.cover} title={p.title} sub={`${p.count} Titel`} menu={() => plMenu(p, go)} onOpen={() => go({ k: 'playlist', p })} onPlay={() => api.playlistTracks(p.id).then(t => t.length && play(t, 0)).catch(e => toast(e.message))} />
const TrackCard = ({ t, list, i }: { t: Track; list: Track[]; i: number }) => <Card cover={t.cover} url={t.coverUrl} title={t.title} sub={t.artist} onOpen={() => play(list, i)} onPlay={() => play(list, i)} />
async function playAlbum(a: Album) { const tr = await api.albumTracks(a.id); if (tr.length) play(tr, 0) }
const AlbumCard = ({ a, go }: { a: Album; go: Go }) => <Card cover={a.cover} title={a.title} sub={`${a.year || ''} · ${a.artist}`.replace(/^ · /, '')} menu={() => albumMenu(a, go)} onOpen={() => go({ k: 'album', a })} onPlay={() => playAlbum(a).catch(e => toast(e.message))} />

// ---------- Startseite ----------
export function HomeView({ go, lib }: { go: Go; lib: Library | null }) {
  const { d, e, busy } = useAsync<Home>(() => api.home(), [])
  if (busy) return <Loading text="Deine Startseite wird zusammengestellt …" />
  if (e || !d) return <ErrorBox e={e || 'keine Daten'} />
  const pls = d.playlists
  return (
    <div className="main-in">
      <h1 style={{ fontSize: 30, fontWeight: 800, letterSpacing: -0.5, padding: '24px 0 0' }}>{greet()}</h1>
      <div className="quick">
        {d.recent.slice(0, 2).map((t, i) => <button key={t.id} className="q" onClick={() => play(d.recent, i)}><Cov id={t.cover} url={t.coverUrl} w={80} name={t.title} /><span>{t.title}</span><span className="pl"><Play s={20} /></span></button>)}
        {pls.slice(0, 6).map(p => <button key={p.id} className="q" onClick={() => go({ k: 'playlist', p })}><Cov id={p.cover} w={80} name={p.title} /><span>{p.title}</span><span className="pl"><Play s={20} /></span></button>)}
      </div>
      {d.recent.length === 0 && pls.length === 0 && <div className="empty">Noch nichts da.</div>}
      {d.recent.length > 0 && <Shelf title="Zuletzt gespielt">{d.recent.slice(0, 8).map((t, i) => <TrackCard key={t.id} t={t} list={d.recent} i={i} />)}</Shelf>}
      {d.suggestions.length > 0 && <Shelf title="Vorschläge für dich">{d.suggestions.map(p => <Card key={p.id} cover={p.cover} title={p.title} sub={`${p.count} Titel`} menu={() => plMenu(p, go)} onOpen={() => go({ k: 'playlist', p })} onAdd={() => api.smartSave(p.rule).then(() => reloadLib()).then(() => toast(`„${p.title}“ zur Bibliothek hinzugefügt`)).catch(e => toast(e.message))} />)}</Shelf>}
      {pls.length > 0 && <Shelf title="Deine Playlists" more={<button onClick={() => go({ k: 'library' })}>Alle anzeigen</button>}>{pls.map(p => <PlCard key={p.id} p={p} go={go} />)}</Shelf>}
      {d.newest.length > 0 && <Shelf title="Neu in deiner Bibliothek">{d.newest.slice(0, 8).map(a => <AlbumCard key={a.id} a={a} go={go} />)}</Shelf>}
      {d.discoveries.tracks.length > 0 && <Shelf title="Entdeckungen" more={<button onClick={() => go({ k: 'mix', m: d.discoveries })}>Alle anzeigen</button>}>{d.discoveries.tracks.slice(0, 8).map((t, i) => <TrackCard key={t.id} t={t} list={d.discoveries.tracks} i={i} />)}</Shelf>}
      {lib && lib.artists.length > 0 && <Shelf title="Deine Künstler">{lib.artists.slice(0, 8).map(a => <Card key={a.id} cover={a.cover} title={a.name} sub="Künstler" circ menu={() => artistMenu(a, go)} onOpen={() => go({ k: 'artist', a })} />)}</Shelf>}
    </div>
  )
}

// ---------- Tabelle ----------
export function TrackTable({ tracks, scroller, onPlay, numbered = true }: { tracks: Track[]; scroller: React.RefObject<HTMLElement | null>; onPlay?: (i: number) => void; numbered?: boolean }) {
  if (!tracks.length) return <div className="empty">Keine Titel.</div>
  return (
    <div role="table" aria-label="Titelliste">
      <div className="th"><span style={{ textAlign: 'right' }}>#</span><span>Titel</span><span>Album</span><span /><span style={{ textAlign: 'right' }}>Dauer</span><span /></div>
      <VList items={tracks} h={56} scroller={scroller} render={(t, i) => <TrackRow t={t} i={i} list={tracks} numbered={numbered} onPlay={onPlay || (k => play(tracks, k))} />} />
    </div>
  )
}

// ---------- Suche ----------
const norm = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const ytCache = new Map<string, Track[]>()
type Idx = { tracks: [string, Track][]; albums: [string, Album][]; artists: [string, Artist][]; pls: [string, Playlist][] }
const idxCache = new WeakMap<Library, Idx>()
function indexOf(lib: Library): Idx {
  let i = idxCache.get(lib)
  if (!i) { i = { tracks: lib.tracks.map(t => [norm(`${t.title} ${t.artist} ${t.album}`), t]), albums: lib.albums.map(a => [norm(`${a.title} ${a.artist}`), a]), artists: lib.artists.map(a => [norm(a.name), a]), pls: lib.playlists.map(p => [norm(p.title), p]) }; idxCache.set(lib, i) }
  return i
}
// Lokale Suche rein im Speicher (alle Wörter müssen vorkommen), Treffer die mit dem Suchwort beginnen zuerst
export function searchLocal(lib: Library, q: string) {
  const ws = norm(q).split(/\s+/).filter(Boolean); const ix = indexOf(lib)
  const pick = <T,>(arr: [string, T][], n: number) => { const hit = arr.filter(([k]) => ws.every(w => k.includes(w))); hit.sort((a, b) => Number(!a[0].startsWith(ws[0])) - Number(!b[0].startsWith(ws[0]))); return hit.slice(0, n).map(x => x[1]) }
  return { tracks: pick(ix.tracks, 25), albums: pick(ix.albums, 12), artists: pick(ix.artists, 8), playlists: pick(ix.pls, 8) }
}

const HK = 'tonwerk.searchHist'
const readHist = (): string[] => { try { return JSON.parse(localStorage.getItem(HK) || '[]') } catch { return [] } }
const saveHist = (q: string) => { const k = q.trim(); if (k.length < 2) return; localStorage.setItem(HK, JSON.stringify([k, ...readHist().filter(x => x.toLowerCase() !== k.toLowerCase())].slice(0, 10))) }
type Cat = 'alle' | 'titel' | 'alben' | 'künstler' | 'playlists' | 'youtube'
const CATS: [Cat, string][] = [['alle', 'Alle'], ['titel', 'Titel'], ['alben', 'Alben'], ['künstler', 'Künstler'], ['playlists', 'Playlists'], ['youtube', 'YouTube']]

export function SearchView({ q, go, scroller, lib, onPick }: { q: string; onPick: (v: string) => void; go: Go; scroller: React.RefObject<HTMLElement | null>; lib: Library | null }) {
  const [dq, setDq] = useState(q)
  const [cat, setCat] = useState<Cat>('alle'); const [hist, setHist] = useState(readHist)
  useEffect(() => { const t = setTimeout(() => { saveHist(q); setHist(readHist()) }, 1500); return () => clearTimeout(t) }, [q])
  useEffect(() => { const t = setTimeout(() => setDq(q), 180); return () => clearTimeout(t) }, [q])
  const loc = useMemo(() => (lib && q.trim().length > 1 ? searchLocal(lib, q) : { tracks: [], albums: [], artists: [], playlists: [] }), [lib, q])
  const [ytr, setYt] = useState<{ q: string; v: Track[]; err?: boolean }>({ q: '', v: [] })
  useEffect(() => {
    const k = dq.trim(); if (k.length < 2) return
    const hit = ytCache.get(k.toLowerCase()); if (hit) { setYt({ q: dq, v: hit }); return }
    let dead = false
    api.searchYt(k).then(v => { ytCache.set(k.toLowerCase(), v); if (!dead) setYt({ q: dq, v }) }).catch(() => { if (!dead) setYt({ q: dq, v: [], err: true }) })
    return () => { dead = true }
  }, [dq])
  const ytBusy = q.trim().length > 1 && ytr.q !== q
  const ytv = ytr.q === dq || ytr.q === q ? ytr.v : []
  const d = { ...loc, yt: ytv }
  const mixed = useMemo(() => [...d.tracks, ...d.yt.filter(y => !d.tracks.some(t => t.id === y.id))], [d.tracks, d.yt])
  if (q.trim().length < 2) return (
    <div className="main-in"><div style={{ paddingTop: 24 }} />
      {hist.length > 0 && <><h2 className="sec" style={{ marginTop: 0 }}>Zuletzt gesucht <button className="link" onClick={() => { localStorage.removeItem(HK); setHist([]) }}>Verlauf löschen</button></h2>
        <div className="chips">{hist.map(h => <button key={h} className="chip" onClick={() => onPick(h)}>{h}</button>)}</div></>}
      
    </div>
  )
  const show = (c: Cat) => cat === 'alle' || cat === c
  const best = d.tracks[0]
  return (
    <div className="main-in">
      <div className="chips" style={{ paddingTop: 20 }} role="group" aria-label="Kategorie">
        {CATS.map(([k, l]) => <button key={k} className={'chip' + (cat === k ? ' on' : '')} aria-pressed={cat === k} onClick={() => setCat(k)}>{l}</button>)}
      </div>
      {best && cat === 'alle' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px,1fr) 2fr', gap: 24 }}>
          <div><h2 className="sec" style={{ marginTop: 0 }}>Bestes Ergebnis</h2>
            <div className="card" style={{ padding: 20 }}>
              <Cov id={best.cover} url={best.coverUrl} cls="cov" w={96} name={best.title} /><div style={{ height: 16 }} />
              <div className="t1" style={{ fontSize: 28, fontWeight: 800 }}>{best.title}</div>
              <div className="t2">{best.artist}</div>
              <button className="playbig" style={{ marginTop: 16 }} aria-label="Abspielen" onClick={() => play(mixed, 0)}><Play s={26} /></button>
            </div>
          </div>
          <div><h2 className="sec" style={{ marginTop: 0 }}>Titel</h2>
            {mixed.slice(0, 4).map((t, i) => <TrackRow key={t.id} t={t} i={i} list={mixed} numbered={false} onPlay={k => play(mixed, k)} />)}
          </div>
        </div>
      )}
      {show('playlists') && d.playlists.length > 0 && <Shelf title="Playlists">{d.playlists.map(p => <Card key={p.id} cover={p.cover} title={p.title} sub={`${p.count} Titel`} onOpen={() => go({ k: 'playlist', p })} />)}</Shelf>}
      {show('künstler') && d.artists.length > 0 && <Shelf title="Künstler">{d.artists.map(a => <Card key={a.id} cover={a.cover} title={a.name} sub="Künstler" circ menu={() => artistMenu(a, go)} onOpen={() => go({ k: 'artist', a })} />)}</Shelf>}
      {show('alben') && d.albums.length > 0 && <Shelf title="Alben">{d.albums.map(a => <AlbumCard key={a.id} a={a} go={go} />)}</Shelf>}
      {(show('titel') || show('youtube')) && <>
        <h2 className="sec">{cat === 'youtube' ? 'YouTube' : 'Alle Titel'}</h2>
        <TrackTable tracks={cat === 'titel' ? d.tracks : cat === 'youtube' ? d.yt : mixed} scroller={scroller} numbered={false} />
      </>}
      {ytBusy && show('youtube') && <div className="skel-list" aria-label="YouTube lädt">{[0, 1, 2, 3].map(i => <div key={i} className="skel" />)}</div>}
      {!ytBusy && mixed.length === 0 && d.albums.length + d.artists.length + d.playlists.length === 0 && <div className="empty">Nichts gefunden für „{q}“.</div>}
    </div>
  )
}

// ---------- Bibliothek ----------
type Kind = 'alle' | 'alben' | 'künstler' | 'playlists'
export type Sort = 'neu' | 'az' | 'artist'
export function libItems(lib: Library, kind: Kind, sort: Sort, f: string) {
  const items: { key: string; title: string; sub: string; cover: string; circ?: boolean; open: Route; created?: string }[] = []
  if (kind === 'alle' || kind === 'playlists') for (const p of lib.playlists) items.push({ key: p.id, title: p.title, sub: `${p.smart ? 'Smart-Playlist' : 'Playlist'} · ${p.count} Titel`, cover: p.cover, open: { k: 'playlist', p } })
  if (kind === 'alle' || kind === 'alben') for (const a of lib.albums) items.push({ key: a.id, title: a.title, sub: `Album · ${a.artist}`, cover: a.cover, open: { k: 'album', a }, created: a.created })
  if (kind === 'alle' || kind === 'künstler') for (const a of lib.artists) items.push({ key: a.id, title: a.name, sub: 'Künstler', cover: a.cover, circ: true, open: { k: 'artist', a } })
  const fl = f.trim().toLowerCase()
  const out = fl ? items.filter(i => (i.title + ' ' + i.sub).toLowerCase().includes(fl)) : items
  if (sort === 'az') out.sort((a, b) => a.title.localeCompare(b.title, 'de'))
  else if (sort === 'artist') out.sort((a, b) => a.sub.localeCompare(b.sub, 'de') || a.title.localeCompare(b.title, 'de'))
  else out.sort((a, b) => (b.created || '').localeCompare(a.created || ''))
  return out
}
export function LibraryView({ lib, go }: { lib: Library | null; go: Go }) {
  const [kind, setKind] = useState<Kind>('alle'); const [sort, setSort] = useState<Sort>('neu'); const [f, setF] = useState('')
  const items = useMemo(() => (lib ? libItems(lib, kind, sort, f) : []), [lib, kind, sort, f])
  if (!lib) return <Loading text="Bibliothek wird geladen …" />
  return (
    <div className="main-in">
      <h1 style={{ fontSize: 30, fontWeight: 800, padding: '24px 0 8px', display: 'flex', alignItems: 'center', gap: 16 }}>Deine Bibliothek<button className="chip" style={{ fontSize: 13, fontWeight: 600 }} onClick={() => go({ k: 'smart' })}>Smart-Playlists</button></h1>
      <div className="chips" style={{ padding: '8px 0', alignItems: 'center' }} role="group" aria-label="Filter">
        {(['alle', 'alben', 'künstler', 'playlists'] as Kind[]).map(k => <button key={k} className={'chip' + (kind === k ? ' on' : '')} aria-pressed={kind === k} onClick={() => setKind(k)}>{k[0].toUpperCase() + k.slice(1)}</button>)}
        <span style={{ flex: 1 }} />
        <input className="sel" aria-label="In Bibliothek filtern" placeholder="Filtern" value={f} onChange={e => setF(e.target.value)} style={{ width: 160 }} />
        <select className="sel" aria-label="Sortierung" value={sort} onChange={e => setSort(e.target.value as Sort)}>
          <option value="neu">Zuletzt hinzugefügt</option><option value="az">Alphabetisch</option><option value="artist">Nach Künstler</option>
        </select>
      </div>
      <div style={{ color: 'var(--sub)', fontSize: 13, padding: '4px 0 12px' }}>{lib.tracks.length} Titel · {lib.albums.length} Alben · {lib.artists.length} Künstler</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(176px, 1fr))', gap: 16 }}>
        {items.slice(0, 240).map(i => <Card key={i.key} cover={i.cover} title={i.title} sub={i.sub} circ={i.circ} menu={() => (i.open.k === 'playlist' ? plMenu(i.open.p, go) : i.open.k === 'album' ? albumMenu(i.open.a, go) : i.open.k === 'artist' ? artistMenu(i.open.a, go) : [])} onOpen={() => go(i.open)} />)}
      </div>
      {items.length > 240 && <div className="empty">{items.length - 240} weitere. Filtere, um sie zu finden.</div>}
      {items.length === 0 && <div className="empty">Nichts gefunden.</div>}
    </div>
  )
}

export function LikedView({ lib, scroller }: { lib: Library | null; scroller: React.RefObject<HTMLElement | null> }) {
  const p = usePlayer()
  const { d: ytFav } = useAsync(() => api.favTracks().catch(() => [] as Track[]), [p.favs])
  const tracks = useMemo(() => (lib ? [...lib.tracks.filter(t => p.favs.includes(t.id)), ...(ytFav || []).filter(t => p.favs.includes(t.id))] : []), [lib, p.favs, ytFav])
  return <Detail kind="Playlist" title="Lieblingstitel" sub={`${tracks.length} Titel`} cover={tracks[0]?.cover} tracks={tracks} scroller={scroller} color="#4b3a8c" />
}

// ---------- Detailseiten ----------
// Dominante Farbe aus dem Cover (kleines Bild, Canvas) für den Kopf-Verlauf
const colorCache = new Map<string, string>()
export function useCoverColor(id?: string, url?: string, fallback = '#3a3a3a', artist?: string) {
  const src0 = url ? `tw://img/url:${encodeURIComponent(url)}?w=64` : id ? `tw://img/${encodeURIComponent(id)}?w=64` : artist ? `tw://img/art:${encodeURIComponent(artist)}?w=64` : ''
  const src = src0
  const alt = id && artist ? `tw://img/art:${encodeURIComponent(artist)}?w=64` : ''
  const [c, setC] = useState(() => colorCache.get(src) || fallback)
  useEffect(() => {
    if (!src) return setC(fallback)
    const hit = colorCache.get(src); if (hit) return setC(hit)
    let dead = false
    const im = new Image(); im.crossOrigin = 'anonymous'
    im.onload = () => {
      try {
        const cv = document.createElement('canvas'); cv.width = cv.height = 16
        const x = cv.getContext('2d', { willReadFrequently: true })!; x.drawImage(im, 0, 0, 16, 16)
        const px = x.getImageData(0, 0, 16, 16).data
        let r = 0, g = 0, b = 0, w = 0
        for (let i = 0; i < px.length; i += 4) {
          const mx = Math.max(px[i], px[i + 1], px[i + 2]), mn = Math.min(px[i], px[i + 1], px[i + 2])
          const wt = 0.15 + (mx - mn) / 255 + (mx > 30 && mx < 230 ? 0.3 : 0)
          r += px[i] * wt; g += px[i + 1] * wt; b += px[i + 2] * wt; w += wt
        }
        // abdunkeln, damit weißer Text lesbar bleibt
        const k = 0.72
        const col = `rgb(${Math.round(r / w * k)},${Math.round(g / w * k)},${Math.round(b / w * k)})`
        colorCache.set(src, col); if (!dead) setC(col)
      } catch { /* Canvas gesperrt: Fallback bleibt */ }
    }
    im.onerror = () => { if (alt && im.src !== alt) im.src = alt }
    im.src = src
    return () => { dead = true }
  }, [src, alt, fallback])
  return c
}

const nf = new Intl.NumberFormat('de-DE')
const short = (v: string) => v.replace(/^([\d.,]+)\s*M\b/, '$1 Mio.').replace(/^([\d.,]+)\s*K\b/, '$1 Tsd.').replace(/^([\d.,]+)\s*B\b/, '$1 Mrd.')
export const durText = (sec: number) => { const m = Math.round(sec / 60); return m >= 60 ? `${Math.floor(m / 60)} Std. ${m % 60} Min.` : `${m} Min.` }

export function PlayBig({ tracks }: { tracks: Track[] }) {
  const p = usePlayer(); const cur = current()
  const inList = !!cur && tracks.some(t => t.id === cur.id)
  const on = inList && p.playing
  return <button className="playbig" aria-label={on ? 'Pause' : 'Abspielen'} title={on ? 'Pause' : 'Abspielen'} disabled={!tracks.length} onClick={() => (inList ? toggle() : play(tracks, 0))}>{on ? <Pause s={26} /> : <Play s={26} />}</button>
}
export function ShuffleBtn({ tracks }: { tracks: Track[] }) {
  const p = usePlayer()
  return <button className={'ghost big' + (p.shuffle ? ' on' : '')} aria-label="Zufallswiedergabe" aria-pressed={p.shuffle} title="Zufallswiedergabe" disabled={!tracks.length}
    onClick={() => { if (!p.shuffle) toggleShuffle(); play(tracks, Math.floor(Math.random() * tracks.length)) }}><ShuffleI s={32} /></button>
}

async function dlTracks(ts: Track[]) {
  ts.forEach(rememberName)
  try { const r = await api.dlMany(ts); toast(r.queued ? `${r.queued} in der Download-Warteschlange${r.skipped ? `, ${r.skipped} übersprungen` : ''}` : 'Nichts zu laden: alles schon vorhanden') } catch (e) { toast((e as Error).message) }
}
function SelectBar({ tracks, onRemove }: { tracks: Track[]; onRemove?: (entries: string[]) => Promise<void> }) {
  const m = useMulti()
  const dls = tracks.filter(t => t.src === 'yt')
  if (!m.on) return <>
    {dls.length > 0 && <button className="chip" onClick={() => dlTracks(dls)}>Alle herunterladen ({dls.length})</button>}
    <button className="chip" disabled={!tracks.length} onClick={() => multiMode(true)}>Auswählen</button>
  </>
  const sel = tracks.filter(t => m.ids.has(t.id)); const selDl = sel.filter(t => t.src === 'yt'); const all = sel.length === tracks.length
  return <>
    <span style={{ color: 'var(--sub)', fontVariantNumeric: 'tabular-nums' }}>{sel.length} ausgewählt</span>
    <button className="chip" onClick={() => multiAll(all ? [] : tracks.map(t => t.id))}>{all ? 'Keine' : 'Alle'}</button>
    <button className="chip on" disabled={!selDl.length} onClick={() => dlTracks(selDl).then(() => multiMode(false))}>Herunterladen ({selDl.length})</button>
    {onRemove && <button className="chip" disabled={!sel.length} onClick={() => onRemove(sel.map(t => t.plItemId || '').filter(Boolean)).then(() => multiMode(false))}>Entfernen</button>}
    <button className="chip" onClick={() => multiMode(false)}>Fertig</button>
  </>
}

export function Detail({ kind, title, sub, cover, coverUrl, circ, tracks, scroller, color, extra, onRemove, artistLine, year, noTable }: { kind: string; title: string; sub?: string; cover?: string; coverUrl?: string; circ?: boolean; tracks: Track[]; scroller: React.RefObject<HTMLElement | null>; color?: string; extra?: ReactNode; onRemove?: (entries: string[]) => Promise<void>; artistLine?: ReactNode; year?: number; noTable?: boolean }) {
  const total = tracks.reduce((s, t) => s + t.duration, 0)
  const hc = useCoverColor(cover, coverUrl, color)
  useEffect(() => () => multiMode(false), [])
  return (
    <div className="main-in" style={{ ['--hc' as string]: hc }}>
      <div className="hero">
        <div className={'big' + (circ ? ' circ' : '')}>{(cover || coverUrl) && <Cov id={cover} url={coverUrl} cls="cov" w={232} name={title} artist={circ} />}</div>
        <div className="hero-t">
          <div className="kind">{kind}</div>
          <h1 title={title} style={{ fontSize: title.length > 28 ? 48 : title.length > 16 ? 64 : 88 }}>{title}</h1>
          <div className="meta">
            {artistLine}{artistLine && (year || tracks.length) ? ' · ' : ''}{year ? `${year} · ` : ''}{sub}{sub && tracks.length ? ' · ' : ''}
            {tracks.length ? <>{tracks.length} {tracks.length === 1 ? 'Titel' : 'Titel'}{total ? <span className="dim">, {durText(total)}</span> : null}</> : null}
          </div>
        </div>
      </div>
      <div className="actions-bg"><div className="actions">
        <PlayBig tracks={tracks} />
        <ShuffleBtn tracks={tracks} />
        {extra}
        <SelectBar tracks={tracks} onRemove={onRemove} />
      </div></div>
      {!noTable && <TrackTable tracks={tracks} scroller={scroller} />}
    </div>
  )
}
export function AlbumView({ a, scroller, go }: { a: Album; scroller: React.RefObject<HTMLElement | null>; go: Go }) {
  const { d, e, busy } = useAsync(() => api.albumTracks(a.id), [a.id])
  const { d: lib } = useAsync(() => api.library(), [])
  if (busy) return <Loading />
  if (e || !d) return <ErrorBox e={e || ''} />
  const art = lib?.artists.find(x => x.name === a.artist)
  const artistLine = art ? <button className="lnk strong" onClick={() => go({ k: 'artist', a: art })}>{a.artist}</button> : <b>{a.artist}</b>
  return <Detail kind="Album" title={a.title} cover={a.cover} year={a.year} artistLine={artistLine} tracks={d} scroller={scroller} />
}

function ArtistAvatarSmall({ a }: { a: Artist }) { return <Cov id={a.cover} cls="cov" w={200} name={a.name} artist /> }

export function ArtistView({ a, go }: { a: Artist; scroller?: React.RefObject<HTMLElement | null>; go: Go }) {
  const { d, e, busy } = useAsync(() => api.artistTracks(a.id), [a.id])
  const { d: info } = useAsync(() => api.artistInfo(a.id), [a.id])
  const { d: lib } = useAsync(() => api.library(), [])
  const [more, setMore] = useState(false)
  const [kind, setKind] = useState<'alle' | 'album' | 'single' | 'sammlung'>('alle')
  const hc = useCoverColor(a.cover, undefined, '#2d4a3e', a.name)
  const { d: yd } = useAsync(() => api.artistYt(a.name).catch(() => null), [a.name]) // YouTube Music: nur Anzeige, nichts wird geladen
  const [vw, setVw] = useState<Record<string, number>>({})
  useEffect(() => { setVw({}); if (yd && yd.songs.length) api.ytViews(yd.songs.map(x => x.vid)).then(setVw).catch(() => {}) }, [yd])
  const [allYt, setAllYt] = useState(false)
  const [follow, setFollow] = useState(false)
  useEffect(() => { api.kv<string[]>('follow', []).then(l => setFollow(l.includes(a.id))).catch(() => {}); setMore(false); setKind('alle') }, [a.id])
  if (busy) return <Loading />
  if (e || !d) return <ErrorBox e={e || ''} />
  const albums = (lib ? lib.albums.filter(x => x.artist === a.name) : []).slice().sort((x, y) => (y.year || 0) - (x.year || 0))
  const cnt = (al: Album) => d.filter(t => t.albumId === al.rawId).length
  const typeOf = (al: Album) => (cnt(al) <= 3 && cnt(al) > 0 ? 'single' : /best of|greatest|sammlung|collection|hits|anthology/i.test(al.title) ? 'sammlung' : 'album')
  const shownAlb = albums.filter(x => kind === 'alle' || typeOf(x) === kind)
  const kinds = (['album', 'single', 'sammlung'] as const).filter(k => albums.some(x => typeOf(x) === k))
  const own = [...d].sort((x, y) => y.plays - x.plays || (x.title < y.title ? -1 : 1))
  // Beliebt: Reihenfolge und Aufrufzahlen von YouTube Music, vorhandene Titel in der Jellyfin-Version
  const ytTop = yd && yd.songs.length ? yd.songs : null
  const top = ytTop ? ytTop.map(x => x.t) : own
  const vidOf = new Map((ytTop || []).map(x => [x.t.id, x.vid]))
  const shown = top.slice(0, more ? 10 : 5)
  const ytAlb = yd ? yd.albums : []
  const toggleFollow = () => api.kv<string[]>('follow', []).then(l => { const n = l.includes(a.id) ? l.filter(x => x !== a.id) : [...l, a.id]; api.setKv('follow', n); setFollow(n.includes(a.id)); toast(n.includes(a.id) ? `Du folgst ${a.name}` : `Entfolgt: ${a.name}`) })
  return (
    <div className="main-in" style={{ ['--hc' as string]: hc }}>
      <div className="hero artist">
        <div className="big circ"><Cov id={a.cover} cls="cov" w={232} name={a.name} artist /></div>
        <div className="hero-t">
          <div className="kind">Künstler</div>
          <h1 title={a.name} style={{ fontSize: a.name.length > 22 ? 56 : 88 }}>{a.name}</h1>
          {yd && yd.monthlyListeners && <div className="monthly"><b>{short(yd.monthlyListeners)}</b> monatliche Hörer</div>}
          <div className="meta">{albums.length} {albums.length === 1 ? 'Album' : 'Alben'} · {d.length} Titel in deiner Bibliothek</div>
        </div>
      </div>
      <div className="actions-bg"><div className="actions">
        <PlayBig tracks={top} /><ShuffleBtn tracks={d} />
        <button className={'follow' + (follow ? ' on' : '')} aria-pressed={follow} onClick={toggleFollow}>{follow ? 'Gefolgt' : 'Folgen'}</button>
      </div></div>
      <h2 className="sec" style={{ padding: '8px 0 12px' }}>Beliebt</h2>
      <div role="table" aria-label="Beliebte Titel">
        {shown.map((t, i) => { const v = vw[vidOf.get(t.id) || '']; return <TrackRow key={t.id} t={t} i={i} list={top} col={ytTop ? (v ? nf.format(v) : '') : undefined} onPlay={k => play(top, k)} /> })}
      </div>
      {top.length > 5 && <button className="lnk more" onClick={() => setMore(v => !v)}>{more ? 'Weniger anzeigen' : 'Mehr anzeigen'}</button>}
      {albums.length > 0 && <>
        <h2 className="sec" style={{ paddingTop: 32 }}>Diskografie</h2>
        {kinds.length > 1 && <div className="chips" style={{ paddingBottom: 12 }}>
          {(['alle', ...kinds] as const).map(k => <button key={k} className={'chip' + (kind === k ? ' on' : '')} aria-pressed={kind === k} onClick={() => setKind(k)}>{k === 'alle' ? 'Beliebteste Veröffentlichungen' : k === 'album' ? 'Alben' : k === 'single' ? 'Singles und EPs' : 'Sammlungen'}</button>)}
        </div>}
        <div className="shelf wrap">{shownAlb.map(x => <AlbumCard key={x.id} a={x} go={go} />)}</div>
      </>}
      {ytAlb.length > 0 && <>
        <h2 className="sec" style={{ paddingTop: 32 }}>Mehr auf YouTube <small>{ytAlb.length}</small></h2>
        <div className="shelf wrap">{ytAlb.slice(0, allYt ? 200 : 12).map(x => <Card key={x.browseId} url={x.coverUrl} title={x.title} sub={`${x.year ? x.year + ' · ' : ''}${x.type}`} onOpen={() => go({ k: 'ytalbum', browse: x.browseId, title: x.title, artist: a.name, cover: x.coverUrl })} />)}</div>
        {ytAlb.length > 12 && <button className="lnk more" onClick={() => setAllYt(v => !v)}>{allYt ? 'Weniger anzeigen' : `Alle ${ytAlb.length} anzeigen`}</button>}
      </>}
      {info && info.similar.length > 0 && <>
        <h2 className="sec" style={{ paddingTop: 32 }}>Fans mögen auch</h2>
        <div className="shelf wrap">{info.similar.slice(0, 8).map(x => <Card key={x.id} cover={x.cover} title={x.name} sub="Künstler" circ onOpen={() => go({ k: 'artist', a: x })} />)}</div>
      </>}
      {info && (info.overview || info.genres.length > 0) && <>
        <h2 className="sec" style={{ paddingTop: 32 }}>Über</h2>
        <div className="about"><div className="about-cov"><ArtistAvatarSmall a={a} /></div><div className="about-t">{info.genres.length > 0 && <div className="tags">{info.genres.slice(0, 6).map(g => <span key={g} className="tag">{g}</span>)}</div>}{info.overview && <p>{info.overview}</p>}</div></div>
      </>}
    </div>
  )
}
export function PlaylistView({ p, del, lib, scroller, go }: { p: Playlist; del?: boolean; lib: Library | null; scroller: React.RefObject<HTMLElement | null>; go: Go }) {
  const cur = lib?.playlists.find(x => x.id === p.id) ?? p
  const [rev, setRev] = useState(0)
  const { d, e, busy } = useAsync(() => api.playlistTracks(p.id), [p.id, rev])
  if (busy && !d) return <Loading />
  if (e || !d) return <ErrorBox e={e || ''} />
  const sug = p.id.startsWith('sg:')
  const remove = p.smart ? undefined : async (entries: string[]) => { try { await api.plRemove(p.id, entries); await reloadLib(); setRev(v => v + 1) } catch (x) { toast((x as Error).message) } }
  const add = () => api.smartSave((p as Playlist & { rule: SmartRule }).rule).then(() => reloadLib()).then(() => { toast(`„${p.title}“ zur Bibliothek hinzugefügt`); go({ k: 'library' }) }).catch(x => toast(x.message))
  return <Detail kind={cur.smart ? 'Smart-Playlist' : 'Playlist'} title={cur.title} cover={cur.cover} tracks={d} scroller={scroller} color="#4a3a2d" onRemove={remove}
    extra={sug ? <button className="chip on" onClick={add}>Zur Bibliothek hinzufügen</button> : <PlaylistActions p={cur} go={go} reload={() => setRev(v => v + 1)} openDelete={del} />} />
}
export function MixView({ m, scroller }: { m: Mix; scroller: React.RefObject<HTMLElement | null> }) {
  const extra = m.famCount !== undefined ? <span style={{ color: 'var(--sub)', fontSize: 13 }}>{m.famCount} vertraut · {m.discCount} neu</span> : null
  return <Detail kind="Mix" title={m.title} sub={m.sub} cover={mixCover(m)} tracks={m.tracks} scroller={scroller} color="#2d3f5a" extra={extra} />
}
export function YtAlbumView({ r, scroller }: { r: Extract<Route, { k: 'ytalbum' }>; scroller: React.RefObject<HTMLElement | null> }) {
  const { d, e, busy } = useAsync(() => api.ytAlbum(r.browse), [r.browse])
  if (busy) return <Loading text="Album von YouTube wird geladen …" />
  if (e || !d) return <ErrorBox e={e || ''} />
  const all = d.tracks
  return <Detail kind="Album · YouTube" title={d.title || r.title} sub={r.artist} cover={all[0]?.cover} coverUrl={all[0]?.coverUrl} tracks={all} scroller={scroller} />
}

// ---------- Downloads ----------
export function DownloadsView() {
  const st = useDl()
  const { d: done, busy } = useAsync(() => api.dlList(), [Object.values(st).filter(s => s.status === 'fertig').length])
  const active = Object.entries(st).filter(([, s]) => s.status !== 'fertig')
  return (
    <div className="main-in">
      <h1 style={{ fontSize: 30, fontWeight: 800, padding: '24px 0 8px' }}>Downloads</h1>
      <h2 className="sec">Warteschlange</h2>
      {active.length === 0 && <div className="empty" style={{ padding: 16 }}>Keine laufenden Downloads.</div>}
      {active.map(([id, s]) => (
        <div key={id} className="dl-row"><div className="t"><div className="t1">{dlName(id)}</div><div className="t2" style={{ color: 'var(--sub)', fontSize: 13 }}>{s.label || s.status}{s.pct ? ` · ${Math.round(s.pct)} %` : ''}{s.error ? ` · ${s.error}` : ''}{s.dup ? ' · schon in Jellyfin' : ''}</div></div>
          {s.status === 'Fehler' && <button className="chip" onClick={() => (s.retry ? api.dlRetry(id) : Promise.resolve())}>Erneut versuchen</button>}
          {s.status === 'läuft' && <progress value={s.pct || 0} max={100} style={{ width: 120, accentColor: '#1ed760' }} />}</div>
      ))}
      <h2 className="sec">Heruntergeladen <small>{done?.length ?? 0} Titel</small></h2>
      {busy && <Loading />}
      {(done || []).map(t => (
        <div key={t.id} className="dl-row"><Cov id={t.cover} url={t.coverUrl} w={56} name={t.title} /><div className="t"><div className="t1">{t.title}</div><div className="t2" style={{ color: 'var(--sub)', fontSize: 13 }}>{t.artist} · {t.album}</div></div>
          <button className="ghost" aria-label="Abspielen" onClick={() => play([t], 0)}><Play s={20} /></button></div>
      ))}
    </div>
  )
}

// ---------- Rechte Seitenleiste ----------
export function RightPanel({ tab, setTab, close, go }: { tab: 'np' | 'queue' | 'lyrics'; setTab: (t: 'np' | 'queue' | 'lyrics') => void; close: () => void; go: Go }) {
  const t = current()
  return (
    <aside className="rpanel" aria-label="Seitenleiste">
      <div className="rp-h"><b>{tab === 'queue' ? 'Warteschlange' : tab === 'lyrics' ? 'Songtext' : 'Aktueller Titel'}</b><button className="ghost" aria-label="Seitenleiste schließen" onClick={close}><X s={20} /></button></div>
      <div className="rp-tabs" role="tablist">
        {([['np', 'Titel'], ['queue', 'Warteschlange'], ['lyrics', 'Songtext']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={'chip' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'queue' ? <QueuePanel /> : !t ? <div className="empty">Nichts in Wiedergabe.</div> : tab === 'lyrics' ? <LyricsPanel t={t} /> : <NowPlaying t={t} go={go} />}
    </aside>
  )
}
function NowPlaying({ t, go }: { t: Track; go: Go }) {
  const { d: lib } = useAsync(() => api.library(), [])
  const art = lib?.artists.find(a => a.name === t.albumArtist || a.name === t.artist)
  return (
    <div>
      <div className="np-cov" style={{ overflow: 'hidden' }}><Cov id={t.cover} url={t.coverUrl} cls="cov" w={340} name={t.title} /></div>
      <div className="np-t">{t.title}</div>
      <div className="np-a">{art ? <button onClick={() => go({ k: 'artist', a: art })} style={{ textDecoration: 'none' }}>{t.artist}</button> : t.artist}</div>
      <div className="np-a" style={{ fontSize: 13, paddingTop: 4 }}>{t.album}{t.year ? ` · ${t.year}` : ''}</div>
      <div style={{ padding: '12px 16px', display: 'flex', gap: 12 }}><DlBtn t={t} /></div>
      {t.why && <div className="np-a" style={{ fontSize: 13, paddingTop: 12 }}>{t.why}</div>}
      {t.genres?.length > 0 && <div className="np-a" style={{ fontSize: 13, paddingTop: 4 }}>{t.genres.join(', ')}</div>}
    </div>
  )
}
function QueuePanel() {
  const p = usePlayer(); const cur = current()
  const after = p.queue.slice(p.idx + 1, p.idx + 51)
  const [drag, setDrag] = useState<{ kind: 'u' | 'q'; i: number } | null>(null); const [over, setOver] = useState<string>('')
  const drop = (kind: 'u' | 'q', i: number) => {
    if (drag && drag.kind === kind) { if (kind === 'u') moveUpNext(drag.i, i); else moveQueue(p.idx + 1 + drag.i, p.idx + 1 + i) }
    setDrag(null); setOver('')
  }
  const dnd = (kind: 'u' | 'q', i: number) => ({ draggable: true, onDragStart: (e: React.DragEvent) => { e.dataTransfer.effectAllowed = 'move'; setDrag({ kind, i }) }, onDragEnd: () => { setDrag(null); setOver('') },
    onDragOver: (e: React.DragEvent) => { if (drag?.kind === kind) { e.preventDefault(); setOver(kind + i) } }, onDrop: (e: React.DragEvent) => { e.preventDefault(); drop(kind, i) },
    dragging: drag?.kind === kind && drag.i === i, over: over === kind + i && !(drag?.kind === kind && drag.i === i) })
  return (
    <div style={{ padding: '0 8px 16px' }}>
      {cur && <><div className="qsec">Wird gespielt</div><QRow t={cur} on /></>}
      {p.upNext.length > 0 && <><div className="qsec">Deine Warteschlange<button onClick={clearUpNext}>Leeren</button></div>
        {p.upNext.map((t, i) => <QRow key={t.id + i} t={t} onRemove={() => removeUpNext(i)} dnd={dnd('u', i)} />)}</>}
      {after.length > 0 && <><div className="qsec">Als Nächstes · ziehen zum Umsortieren</div>
        {after.map((t, i) => <QRow key={t.id + i} t={t} onPlay={() => jumpTo(p.idx + 1 + i)} dnd={dnd('q', i)} />)}</>}
      {!cur && <div className="empty">Die Warteschlange ist leer.</div>}
    </div>
  )
}
type DnD = { draggable: boolean; onDragStart: (e: React.DragEvent) => void; onDragEnd: () => void; onDragOver: (e: React.DragEvent) => void; onDrop: (e: React.DragEvent) => void; dragging: boolean; over: boolean }
function QRow({ t, on, onPlay, onRemove, dnd }: { t: Track; on?: boolean; onPlay?: () => void; onRemove?: () => void; dnd?: DnD }) {
  const { dragging, over, ...h } = dnd || ({} as DnD)
  return (
    <div className={'row-i' + (on ? ' on' : '') + (dragging ? ' drag' : '') + (over ? ' over' : '')} style={{ cursor: onPlay ? 'pointer' : 'default' }} onDoubleClick={onPlay} {...(dnd ? h : {})}>
      {dnd && <span className="grip" aria-hidden="true">⋮⋮</span>}
      <Cov id={t.cover} url={t.coverUrl} w={48} name={t.title} /><div className="t"><div className="t1" style={on ? { color: 'var(--accent)' } : undefined}>{t.title}</div><div className="t2">{t.artist}</div></div>
      {onPlay && <button className="ghost" aria-label="Abspielen" onClick={onPlay}><Play s={18} /></button>}
      {onRemove && <button className="ghost" aria-label="Entfernen" onClick={onRemove}><X s={18} /></button>}
    </div>
  )
}
export function LyricsPanel({ t }: { t: Track }) {
  const { pos } = useTime()
  const { d, e, busy } = useAsync<Lyrics>(() => api.lyrics(t), [t.id])
  const box = useRef<HTMLDivElement>(null)
  const act = d ? d.synced.reduce((k, l, i) => (l.t <= pos ? i : k), -1) : -1
  useEffect(() => { box.current?.querySelector('p.a')?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, [act])
  if (busy) return <Loading text="Songtext wird gesucht …" />
  if (e || !d || (!d.synced.length && !d.plain)) return <div className="empty">Kein Songtext gefunden.</div>
  if (!d.synced.length) return <div className="lyr plain">{d.plain}</div>
  return <div className="lyr" ref={box}>{d.synced.map((l, i) => <p key={i} className={i === act ? 'a' : ''} onClick={() => seek(l.t)}>{l.s || '♪'}</p>)}</div>
}

export { Heart, Down, fmt }

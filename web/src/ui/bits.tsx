import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import type { Track } from '../lib/types'
import { fmt, api } from '../lib/api'
import { useSyncExternalStore } from 'react'
import { usePlayer, current, toggleFav, addNext, addToQueue, toggle } from '../lib/player'
import { Down, Check, Heart, More, Play, Pause } from './Icons'
import { useDl, startDl, toast, reloadLib } from '../lib/store'

const initials = (n = '') => n.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase() || '♪'
const hue = (n = '') => { let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 360; return h }
// Bild über tw://img (Token bleibt im Main). w = Zielbreite in CSS-px, wird mit devicePixelRatio multipliziert.
// Kette: Jellyfin/Haupt-ID -> coverUrl (YouTube) -> Künstler-Fallback (name) -> Initialen
export function Cov({ id, url, cls = 'cov', w = 300, name, artist = false }: { id?: string; url?: string; cls?: string; w?: number; name?: string; artist?: boolean }) {
  const px = Math.ceil(w * Math.min(2, window.devicePixelRatio || 1))
  const chain = [id && `tw://img/${encodeURIComponent(id)}?w=${px}`, url && `tw://img/url:${encodeURIComponent(url)}?w=${px}`, artist && name && `tw://img/art:${encodeURIComponent(name)}?w=${px}`, artist && name && `tw://img/aal:${encodeURIComponent(name)}?w=${px}`].filter(Boolean) as string[]
  const key = chain.join('|')
  const [st, setSt] = useState({ key, n: 0, ok: false })
  const cur = st.key === key ? st : { key, n: 0, ok: false }
  if (cur.n >= chain.length) return <span className={cls + ' ph'} style={{ background: `hsl(${hue(name || id)} 18% 24%)` }} aria-hidden="true"><b>{initials(name)}</b></span>
  return <img className={cls + (cur.ok ? ' ok' : '')} src={chain[cur.n]} decoding="async" loading="lazy" alt="" draggable={false}
    onLoad={() => setSt({ ...cur, ok: true })} onError={() => setSt({ key, n: cur.n + 1, ok: false })} />
}
export const Eq = () => <span className="eq" aria-label="spielt"><i /><i /><i /></span>

// Virtualisierte Liste: nur sichtbare Zeilen im DOM
export function VList<T>({ items, h, render, scroller, overscan = 8 }: { items: T[]; h: number; render: (it: T, i: number) => ReactNode; scroller: React.RefObject<HTMLElement | null>; overscan?: number }) {
  const [st, setSt] = useState({ top: 0, vh: 800 })
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scroller.current; if (!el) return
    const on = () => { const off = box.current ? box.current.offsetTop : 0; setSt({ top: Math.max(0, el.scrollTop - off), vh: el.clientHeight }) }
    on(); el.addEventListener('scroll', on, { passive: true }); window.addEventListener('resize', on)
    return () => { el.removeEventListener('scroll', on); window.removeEventListener('resize', on) }
  }, [scroller, items.length])
  const a = Math.max(0, Math.floor(st.top / h) - overscan), b = Math.min(items.length, Math.ceil((st.top + st.vh) / h) + overscan)
  const style: CSSProperties = { height: items.length * h, position: 'relative' }
  return <div ref={box} style={style}>{items.slice(a, b).map((it, k) => <div key={a + k} style={{ position: 'absolute', top: (a + k) * h, left: 0, right: 0, height: h }}>{render(it, a + k)}</div>)}</div>
}


export function DlBtn({ t }: { t: Track }) {
  const dl = useDl()[t.id]
  if (t.src !== 'yt') return null
  if (dl?.status === 'Fehler') return <button title={`${dl.error || 'Fehler'} – klicken für erneuten Versuch`} aria-label="Erneut versuchen" className="err" onClick={e => { e.stopPropagation(); dl.retry ? api.dlRetry(t.id) : startDl(t) }}><span style={{ fontSize: 11, color: '#ff6b6b' }}>↻</span></button>
  if (dl?.status === 'fertig') return <button title="Heruntergeladen" className="on" aria-label="Heruntergeladen"><Check s={18} /></button>
  if (dl?.status === 'läuft' || dl?.status === 'wartet') return <button title={`Lädt ${Math.round(dl.pct || 0)} %`} aria-label="Lädt"><span style={{ fontSize: 11 }}>{Math.round(dl.pct || 0)}%</span></button>
  return <button title={t.inLib ? 'Schon in der Bibliothek' : 'Herunterladen'} aria-label="Herunterladen" onClick={e => { e.stopPropagation(); startDl(t) }}><Down s={18} /></button>
}

// Markierte Zeile (Einfachklick), listenübergreifend nur eine
let selId = ''; const selSubs = new Set<() => void>()
const setSel = (id: string) => { selId = id; selSubs.forEach(f => f()) }
const useSel = (id: string) => useSyncExternalStore(f => (selSubs.add(f), () => selSubs.delete(f)), () => selId === id)

// Mehrfachauswahl (Download, Entfernen): ein Zustand für die ganze App, wird beim Verlassen der Seite zurückgesetzt
type Multi = { on: boolean; ids: ReadonlySet<string> }
let multi: Multi = { on: false, ids: new Set() }
const msubs = new Set<() => void>()
const emitM = () => msubs.forEach(f => f())
export const useMulti = () => useSyncExternalStore(f => (msubs.add(f), () => msubs.delete(f)), () => multi)
export const multiMode = (on: boolean) => { multi = { on, ids: new Set() }; emitM() }
export const multiToggle = (id: string) => { const ids = new Set(multi.ids); if (ids.has(id)) ids.delete(id); else ids.add(id); multi = { ...multi, ids }; emitM() }
export const multiAll = (ids: string[]) => { multi = { ...multi, ids: new Set(ids) }; emitM() }

// Globale Navigation für Künstler-Links (wird von App gesetzt)
let navFn: ((r: any) => void) | null = null
export const setNavigator = (f: (r: any) => void) => { navFn = f }
export async function openArtist(name: string) {
  const first = name.split(/\s*(?:,|&| feat\.? | x )\s*/i)[0]
  try {
    const lib = await api.library()
    const a = lib.artists.find(x => x.name.toLowerCase() === name.toLowerCase()) || lib.artists.find(x => x.name.toLowerCase() === first.toLowerCase())
    navFn?.(a ? { k: 'artist', a } : { k: 'search', q: first })
  } catch { navFn?.({ k: 'search', q: first }) }
}
export const ArtistName = ({ name }: { name: string }) => <button className="alink" onClick={e => { e.stopPropagation(); openArtist(name) }} onDoubleClick={e => e.stopPropagation()}>{name}</button>

export function TrackRow({ t, i, onPlay, showCover = true, numbered = true, col }: { t: Track; i: number; list: Track[]; onPlay: (i: number) => void; showCover?: boolean; numbered?: boolean; col?: string }) {
  const p = usePlayer()
  const cur = current()?.id === t.id
  const fav = p.favs.includes(t.id)
  const sel = useSel(t.id)
  const m = useMulti(); const checked = m.ids.has(t.id)
  const act = () => (cur ? toggle() : onPlay(i))
  return (
    <div className={'tr' + (cur ? ' cur' : '') + (sel ? ' sel' : '')} role="row" aria-selected={sel} tabIndex={0}
      onClick={() => (m.on ? multiToggle(t.id) : setSel(t.id))} onDoubleClick={m.on ? undefined : act}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); act() } }}
      onContextMenu={e => { e.preventDefault(); setSel(t.id); openCtx(e.clientX, e.clientY, t) }}>
      <span className="n">
        {m.on ? <input type="checkbox" checked={checked} aria-label={`${t.title} auswählen`} onClick={e => e.stopPropagation()} onChange={() => multiToggle(t.id)} /> : <><span className="num">{cur && p.playing ? <Eq /> : numbered ? i + 1 : ''}</span>
        <button className="rowplay" aria-label={cur && p.playing ? `${t.title} pausieren` : `${t.title} abspielen`} onClick={e => { e.stopPropagation(); act() }} onDoubleClick={e => e.stopPropagation()}>{cur && p.playing ? <Pause s={16} /> : <Play s={16} />}</button></>}
      </span>
      <div className="tcell">{showCover && <Cov id={t.cover} url={t.coverUrl} w={40} name={t.title} />}
        <div style={{ minWidth: 0 }}><span className="tt">{t.title}</span><span className="ts"><ArtistName name={t.artist} />{t.why ? ` · ${t.why}` : ''}</span></div></div>
      <span className="al" style={col ? { fontVariantNumeric: 'tabular-nums' } : undefined}>{col ?? t.album}</span>
      <div className="acts"><button className={fav ? 'on' : ''} aria-label="Gefällt mir" onClick={() => toggleFav(t)}><Heart s={18} /></button><DlBtn t={t} /></div>
      <span className="dur">{fmt(t.duration)}</span>
      <div className="acts"><button aria-label="Mehr" onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openCtx(r.left - 200, r.bottom + 4, t) }}><More s={18} /></button></div>
    </div>
  )
}

export type CtxItem = { label: string; run: () => void; sep?: boolean }
let ctxItemsSet: ((v: { x: number; y: number; items: CtxItem[] } | null) => void) | null = null
export const openMenu = (x: number, y: number, items: CtxItem[]) => ctxItemsSet?.({ x, y, items })
function ItemsMenu() {
  const [v, set] = useState<{ x: number; y: number; items: CtxItem[] } | null>(null)
  const box = useRef<HTMLDivElement>(null); const [pos, setPos] = useState({ left: 0, top: 0 })
  useEffect(() => {
    ctxItemsSet = set
    const c = () => set(null); const k = (e: KeyboardEvent) => { if (e.key === 'Escape') set(null) }
    window.addEventListener('click', c); window.addEventListener('keydown', k); window.addEventListener('resize', c); window.addEventListener('blur', c)
    return () => { window.removeEventListener('click', c); window.removeEventListener('keydown', k); window.removeEventListener('resize', c); window.removeEventListener('blur', c); ctxItemsSet = null }
  }, [])
  useLayoutEffect(() => { if (!v || !box.current) return; const w = box.current.offsetWidth, h = box.current.offsetHeight; setPos({ left: Math.max(8, Math.min(v.x, innerWidth - w - 8)), top: Math.max(8, Math.min(v.y, innerHeight - h - 8)) }) }, [v])
  if (!v) return null
  return <div className="ctx" role="menu" ref={box} style={{ left: pos.left, top: pos.top }} onContextMenu={e => e.preventDefault()}>
    {v.items.map((it, i) => it.sep ? <hr key={i} /> : <button key={i} role="menuitem" onClick={() => { set(null); it.run() }}>{it.label}</button>)}
  </div>
}

let ctxSet: ((v: { x: number; y: number; t: Track } | null) => void) | null = null
export const openCtx = (x: number, y: number, t: Track) => ctxSet?.({ x, y, t })
export function CtxMenu() {
  return <><TrackMenu /><ItemsMenu /></>
}
function TrackMenu() {
  const [v, set] = useState<{ x: number; y: number; t: Track } | null>(null)
  const [sub, setSub] = useState(false)
  const [pls, setPls] = useState<{ id: string; title: string }[]>([])
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: 0, top: 0 })
  const [flip, setFlip] = useState(false)
  useEffect(() => {
    ctxSet = t => { setSub(false); set(t) }
    const c = () => set(null); const k = (e: KeyboardEvent) => { if (e.key === 'Escape') set(null) }
    window.addEventListener('click', c); window.addEventListener('keydown', k); window.addEventListener('resize', c); window.addEventListener('blur', c)
    return () => { window.removeEventListener('click', c); window.removeEventListener('keydown', k); window.removeEventListener('resize', c); window.removeEventListener('blur', c); ctxSet = null }
  }, [])
  // Menü im Fenster halten (misst die echte Größe), Untermenü nach links, wenn rechts kein Platz ist
  useLayoutEffect(() => {
    if (!v || !box.current) return
    const w = box.current.offsetWidth, h = box.current.offsetHeight
    setPos({ left: Math.max(8, Math.min(v.x, innerWidth - w - 8)), top: Math.max(8, Math.min(v.y, innerHeight - h - 8)) })
    setFlip(Math.min(v.x, innerWidth - w - 8) + w + 240 > innerWidth)
  }, [v, sub])
  const t0 = v?.t
  useEffect(() => { if (v) api.library().then(l => setPls(l.playlists.filter(p => !p.smart && (t0?.src !== 'yt' || p.id.startsWith('tw:'))))).catch(() => {}) }, [v])
  if (!v) return null
  const { t } = v
  const jf = true
  const addTo = (id: string, title: string) => { set(null); (t.src === 'yt' && !id.startsWith('tw:') ? Promise.reject(new Error('Diese Playlist liegt in Jellyfin und nimmt keine YouTube-Titel an. Wähle eine Tonwerk-Playlist oder lege eine neue an.')) : id.startsWith('tw:') ? api.plAddTracks(id, [t]) : api.plAdd(id, [t.id])).then(() => { reloadLib(); toast(`Zu „${title}“ hinzugefügt`) }).catch(e => toast(e.message)) }
  const newPl = (n: string) => { if (n.trim()) { set(null); (t.src === 'yt' ? api.plCreateLocal(n.trim(), [t]) : api.plCreate(n.trim(), [t.id])).then(() => { reloadLib(); toast(`Playlist „${n}“ angelegt`) }).catch(e => toast(e.message)) } }
  return <div className="ctx" role="menu" ref={box} style={{ left: pos.left, top: pos.top }} onContextMenu={e => e.preventDefault()} onClick={e => { if (!(e.target as HTMLElement).closest('[data-keep]')) return; e.stopPropagation() }}>
    <button onClick={() => { addNext(t); toast('Wird als Nächstes gespielt') }}>Als Nächstes spielen</button>
    <button onClick={() => { addToQueue(t); toast('Zur Warteschlange hinzugefügt') }}>Zur Warteschlange hinzufügen</button>
    <hr />
    {jf && <div className="ctx-sub" onMouseEnter={() => setSub(true)} onMouseLeave={() => setSub(false)}>
      <button data-keep onClick={e => { e.stopPropagation(); setSub(true) }}>Zur Playlist hinzufügen <span>›</span></button>
      {sub && <div className={'ctx ctx-in' + (flip ? ' flip' : '')} data-keep>
        <input className="ctx-new" placeholder="Neue Playlist …" aria-label="Neue Playlist" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') newPl(e.currentTarget.value) }} />
        {pls.map(p => <button key={p.id} onClick={() => addTo(p.id, p.title)}>{p.title}</button>)}
      </div>}
    </div>}
    <button onClick={() => { toggleFav(t); toast('Lieblingssongs aktualisiert') }}>Zu Lieblingssongs hinzufügen / entfernen</button>
    <hr />
    <button onClick={() => openArtist(t.artist)}>Zum Künstler</button>
    {t.albumId && <button onClick={async () => { const l = await api.library(); const al = l.albums.find(x => x.rawId === t.albumId); if (al) navFn?.({ k: 'album', a: al }) }}>Zum Album</button>}
    {t.src === 'yt' && <button onClick={() => startDl(t)}>Herunterladen</button>}
  </div>
}

export function Toast({ msg }: { msg: string }) { return msg ? <div className="toast" role="status">{msg}</div> : null }

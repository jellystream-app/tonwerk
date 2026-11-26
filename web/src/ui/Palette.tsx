// Kommandopalette (Strg+K): Aktionen, lokale Treffer und YouTube in einem Feld, komplett per Tastatur
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Library, Track } from '../lib/types'
import { api } from '../lib/api'
import { play, toggle, next, previous, toggleShuffle, cycleRepeat } from '../lib/player'
import { setTheme, LOOKS, type Look } from '../lib/theme'
import { searchLocal, type Route } from './Views'
import { Cov } from './bits'
import { Home, Library as LibI, Heart, Down, Gear, Play, Shuffle, Next, Prev, Repeat } from './Icons'

type Item = { key: string; group: string; title: string; sub?: string; icon?: React.ReactNode; cover?: { id?: string; url?: string; circ?: boolean }; run: () => void }
const norm = (x: string) => x.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

export default function Palette({ lib, go, close, openSettings, openFs }: { lib: Library | null; go: (r: Route) => void; close: () => void; openSettings: () => void; openFs: () => void }) {
  const [q, setQ] = useState(''); const [sel, setSel] = useState(0)
  const [yt, setYt] = useState<Track[]>([])
  const inp = useRef<HTMLInputElement>(null); const list = useRef<HTMLDivElement>(null)
  useEffect(() => inp.current?.focus(), [])

  useEffect(() => {
    const k = q.trim(); setYt([])
    if (k.length < 3 || k.startsWith('>')) return
    let dead = false
    const t = setTimeout(() => api.searchYt(k).then(v => !dead && setYt(v.slice(0, 5))).catch(() => {}), 350)
    return () => { dead = true; clearTimeout(t) }
  }, [q])

  const actions = useMemo<Item[]>(() => {
    const A = (title: string, icon: React.ReactNode, run: () => void, sub?: string): Item => ({ key: 'a:' + title, group: 'Aktionen', title, icon, run, sub })
    return [
      A('Startseite', <Home s={18} />, () => go({ k: 'home' })), A('Deine Bibliothek', <LibI s={18} />, () => go({ k: 'library' })),
      A('Lieblingstitel', <Heart s={18} />, () => go({ k: 'liked' })), A('Downloads', <Down s={18} />, () => go({ k: 'downloads' })), A('Plugins', <Gear s={18} />, () => go({ k: 'plugins' })), A('Smart-Playlists', <Play s={18} />, () => go({ k: 'smart' })), A('Von Spotify importieren', <Down s={18} />, () => go({ k: 'import' })),
      A('Einstellungen', <Gear s={18} />, openSettings), A('Vollbild-Player', <Play s={18} />, openFs, 'F'),
      A('Wiedergabe / Pause', <Play s={18} />, toggle, 'Leertaste'), A('Nächster Titel', <Next s={18} />, () => next()), A('Vorheriger Titel', <Prev s={18} />, previous),
      A('Zufallswiedergabe umschalten', <Shuffle s={18} />, toggleShuffle), A('Wiederholen umschalten', <Repeat s={18} />, cycleRepeat),
      ...LOOKS.map(([k, l]) => A(`Look: ${l}`, <Gear s={18} />, () => setTheme({ look: k as Look }))),
    ]
  }, [go, openSettings, openFs])

  const items = useMemo<Item[]>(() => {
    const s = q.trim(); const cmd = s.startsWith('>'); const n = norm(cmd ? s.slice(1) : s)
    const act = actions.filter(a => !n || norm(a.title).includes(n))
    if (cmd || !s) return act.slice(0, cmd ? 30 : 8)
    const out: Item[] = []
    if (lib && s.length > 1) {
      const r = searchLocal(lib, s)
      r.artists.slice(0, 3).forEach(a => out.push({ key: a.id, group: 'Künstler', title: a.name, cover: { id: a.cover, circ: true }, run: () => go({ k: 'artist', a }) }))
      r.albums.slice(0, 4).forEach(a => out.push({ key: a.id, group: 'Alben', title: a.title, sub: a.artist, cover: { id: a.cover }, run: () => go({ k: 'album', a }) }))
      r.tracks.slice(0, 6).forEach((t, i, arr) => out.push({ key: t.id, group: 'Titel', title: t.title, sub: t.artist, cover: { id: t.cover }, run: () => play(arr, i) }))
    }
    yt.filter(y => !out.some(o => o.key === y.id)).forEach((t, i, arr) => out.push({ key: t.id, group: 'YouTube', title: t.title, sub: t.artist, cover: { id: t.cover, url: t.coverUrl }, run: () => play(arr, i) }))
    return [...out, ...act.slice(0, 4)]
  }, [q, lib, yt, actions, go])

  useEffect(() => setSel(0), [q])
  useEffect(() => { list.current?.querySelector('.pal-i.on')?.scrollIntoView({ block: 'nearest' }) }, [sel])
  const run = (i: Item | undefined) => { if (!i) return; close(); i.run() }
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(v => Math.min(items.length - 1, v + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(v => Math.max(0, v - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); run(items[sel]) }
    else if (e.key === 'Escape') { e.preventDefault(); close() }
  }
  let last = ''
  return (
    <div className="pal-bg" onMouseDown={close}>
      <div className="pal" role="dialog" aria-modal="true" aria-label="Kommandopalette" onMouseDown={e => e.stopPropagation()}>
        <input ref={inp} value={q} onChange={e => setQ(e.target.value)} onKeyDown={key} placeholder="Suchen oder Befehl … ( > nur Aktionen )" aria-label="Suche oder Befehl" role="combobox" aria-expanded="true" aria-controls="pal-l" />
        <div className="pal-l" id="pal-l" role="listbox" ref={list}>
          {items.length === 0 && <div className="empty" style={{ padding: 28 }}>Nichts gefunden.</div>}
          {items.map((it, i) => {
            const head = it.group !== last; last = it.group
            return <div key={it.key + i}>
              {head && <div className="pal-g">{it.group}</div>}
              <button role="option" aria-selected={i === sel} className={'pal-i' + (i === sel ? ' on' : '')} onMouseMove={() => setSel(i)} onClick={() => run(it)}>
                {it.cover ? <Cov id={it.cover.id} url={it.cover.url} w={36} name={it.title} artist={it.cover.circ} cls={'cov' + (it.cover.circ ? ' round-c' : '')} /> : <span className="ico">{it.icon}</span>}
                <span className="t"><span className="t1" style={{ display: 'block' }}>{it.title}</span>{it.sub && <span className="t2" style={{ display: 'block' }}>{it.sub}</span>}</span>
              </button>
            </div>
          })}
        </div>
      </div>
    </div>
  )
}

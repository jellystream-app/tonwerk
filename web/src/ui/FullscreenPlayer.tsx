// Vollbild-Player (Tonwerk-Stil): großes Cover, Farbverlauf-Hintergrund, Steuerung, Queue, Lyrics, Visualizer
import { useEffect, useRef, useState } from 'react'
import type { Track } from '../lib/types'
import { api, fmt } from '../lib/api'
import { usePlayer, useTime, current, toggle, next, previous, seek, setVolume, toggleMute, toggleShuffle, cycleRepeat, toggleFav, jumpTo, getAnalyser } from '../lib/player'
import { Play, Pause, Next, Prev, Shuffle, Repeat, Heart, Queue, Mic, Vol, Mute, X } from './Icons'
import { extract, type Cols } from './fsColors'
import { FullscreenLyrics } from './FullscreenLyrics'
import './fullscreen.css'

const big = (t: Track, w: number) => (t.coverUrl ? `tw://cover/url:${encodeURIComponent(t.coverUrl)}` : `tw://cover/${encodeURIComponent(t.cover)}?w=${w}`)
const small = (t: Track) => (t.coverUrl ? `tw://cover/url:${encodeURIComponent(t.coverUrl)}` : `tw://cover/${encodeURIComponent(t.cover)}`)
const setNativeFs = (on: boolean) => { try { (window as unknown as { tw?: { call: (n: string, ...a: unknown[]) => Promise<unknown> } }).tw?.call('fullscreen', on).catch(() => {}) } catch { /* egal */ } }
type LyMode = 'off' | 'split' | 'full'
const A = ['#2a3a4a', '#1d2733', '#0d1218']

function Backdrop({ t }: { t: Track }) {
  const [layers, setLayers] = useState<{ k: string; c: Cols }[]>([])
  useEffect(() => {
    let live = true
    extract(small(t)).then(c => live && setLayers(l => (l[l.length - 1]?.k === t.id ? l : [...l.slice(-1), { k: t.id, c }])))
    return () => { live = false }
  }, [t.id]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="fs-bg" aria-hidden="true">
      {layers.map((l, i) => (
        <div key={l.k} className={'fs-bgl' + (i === layers.length - 1 ? ' in' : ' out')} style={{ '--c1': l.c[0], '--c2': l.c[1], '--c3': l.c[2] } as React.CSSProperties} />
      ))}
      <div className="fs-shade" />
    </div>
  )
}

function Cover({ t }: { t: Track }) {
  const [imgs, setImgs] = useState<Track[]>([t])
  useEffect(() => { setImgs(a => (a[a.length - 1].id === t.id ? a : [...a.slice(-1), t])) }, [t.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (imgs.length > 1) { const x = setTimeout(() => setImgs(a => a.slice(-1)), 900); return () => clearTimeout(x) } }, [imgs])
  return (
    <div className="fs-cover">
      {imgs.map((x, i) => (
        <img key={x.id} className={i === imgs.length - 1 ? 'in' : 'out'} src={big(x, 1200)} alt={i === imgs.length - 1 ? `Cover: ${x.album || x.title}` : ''}
          onError={e => { const im = e.currentTarget; if (!im.dataset.f) { im.dataset.f = '1'; im.src = small(x) } }} />
      ))}
    </div>
  )
}

function Viz() {
  const cv = useRef<HTMLCanvasElement>(null)
  const p = usePlayer()
  useEffect(() => {
    const c = cv.current, an = getAnalyser(); if (!c || !an || !p.playing) return
    const g = c.getContext('2d')!; const buf = new Uint8Array(an.frequencyBinCount); let raf = 0
    let last = 0
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      if (document.hidden || now - last < 45) return // max ~30 fps, Pause bei verdecktem Fenster
      last = now
      const dpr = Math.min(1, window.devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight
      if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr }
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h)
      an.getByteFrequencyData(buf)
      const n = 40, gap = 4, bw = (w - gap * (n - 1)) / n
      g.fillStyle = 'rgba(255,255,255,.55)'
      for (let i = 0; i < n; i++) {
        const v = buf[Math.floor(Math.pow(i / n, 1.5) * (buf.length - 8)) + 1] / 255
        const bh = Math.max(4, v * h * 0.95)
        g.beginPath(); g.roundRect(i * (bw + gap), h - bh, bw, bh, 2); g.fill()
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [p.playing])
  useEffect(() => { const c = cv.current; if (c && !p.playing) c.getContext('2d')?.clearRect(0, 0, c.width, c.height) }, [p.playing])
  return <canvas ref={cv} className="fs-viz" aria-hidden="true" />
}

export default function FullscreenPlayer({ onClose, onArtist }: { onClose: () => void; onArtist: (name: string) => void }) {
  const p = usePlayer(); const t = current(); const tm = useTime()
  const [ly, setLy] = useState<LyMode>('off')
  const [qOpen, setQOpen] = useState(false)
  const [idle, setIdle] = useState(false)
  const [size, setSize] = useState(36)
  const [offset, setOffset] = useState(0)
  const [viz, setVizS] = useState(false)
  const setViz = (f: (v: boolean) => boolean) => setVizS(f)
  const first = useRef(true)
  useEffect(() => { if (first.current) { first.current = false; return } api.setKv('fsViz', viz) }, [viz])
  const idleT = useRef<ReturnType<typeof setTimeout>>(undefined)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => { api.kv('fsLyricSize', 36).then(v => setSize(Number(v) || 36)).catch(() => {}); api.kv('fsViz', false).then(v => setVizS(v === true)).catch(() => {}) }, [])
  const changeSize = (d: number) => setSize(s => Math.min(72, Math.max(20, s + d)))
  const sizeFirst = useRef(true)
  useEffect(() => { if (sizeFirst.current) { sizeFirst.current = false; return } api.setKv('fsLyricSize', size) }, [size])

  // Electron-Vollbild an/aus (Esc beendet beides)
  useEffect(() => { setNativeFs(true); root.current?.focus(); return () => setNativeFs(false) }, [])

  // Inaktivität: Controls + Cursor nach 3 s ausblenden
  useEffect(() => {
    const wake = () => { setIdle(false); clearTimeout(idleT.current); idleT.current = setTimeout(() => setIdle(true), 3000) }
    wake()
    window.addEventListener('mousemove', wake); window.addEventListener('mousedown', wake); window.addEventListener('keydown', wake)
    return () => { clearTimeout(idleT.current); window.removeEventListener('mousemove', wake); window.removeEventListener('mousedown', wake); window.removeEventListener('keydown', wake) }
  }, [])

  const st = useRef({ ly, qOpen, volume: p.volume, pos: tm.pos, dur: tm.dur })
  st.current = { ly, qOpen, volume: p.volume, pos: tm.pos, dur: tm.dur }
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range') return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const k = e.key.toLowerCase(), S = st.current
      const eat = () => { e.preventDefault(); e.stopImmediatePropagation() }
      if (e.key === 'Escape') { eat(); if (S.qOpen) setQOpen(false); else onClose() }
      else if (e.key === ' ') { eat(); toggle() }
      else if (e.key === 'ArrowRight') { eat(); seek(Math.min(S.dur || 1e9, S.pos + 5)) }
      else if (e.key === 'ArrowLeft') { eat(); seek(Math.max(0, S.pos - 5)) }
      else if (e.key === 'ArrowUp') { eat(); setVolume(S.volume + 0.05) }
      else if (e.key === 'ArrowDown') { eat(); setVolume(S.volume - 0.05) }
      else if (k === 'n') { eat(); next() }
      else if (k === 'p') { eat(); previous() }
      else if (k === 'l') { eat(); setLy(v => (v === 'off' ? 'split' : v === 'split' ? 'full' : 'off')) }
      else if (k === 'q') { eat(); setQOpen(v => !v) }
      else if (k === 'm') { eat(); toggleMute() }
      else if (k === 'f') { eat(); onClose() }
      else if (k === 'v') { eat(); setViz(v => !v) }
      else if (e.key === '+' || e.key === '=') { eat(); changeSize(2) }
      else if (e.key === '-') { eat(); changeSize(-2) }
      else if (e.key === '[') { eat(); setOffset(o => Math.round((o - 0.5) * 10) / 10) }
      else if (e.key === ']') { eat(); setOffset(o => Math.round((o + 0.5) * 10) / 10) }
    }
    window.addEventListener('keydown', h, true); return () => window.removeEventListener('keydown', h, true)
  }, [onClose])

  if (!t) return (
    <div className="fs" ref={root} tabIndex={-1} role="dialog" aria-label="Vollbild-Player">
      <div className="fs-bg"><div className="fs-bgl in" style={{ '--c1': A[0], '--c2': A[1], '--c3': A[2] } as React.CSSProperties} /></div>
      <button className="fs-x" onClick={onClose} aria-label="Vollbild schließen"><X s={22} /></button>
      <div className="fs-none">Nichts in Wiedergabe.</div>
    </div>
  )
  const fav = p.favs.includes(t.id)
  const pct = tm.dur ? Math.min(100, (tm.pos / tm.dur) * 100) : 0
  const after = p.queue.slice(p.idx + 1, p.idx + 31)
  const vol = p.muted ? 0 : p.volume

  return (
    <div className={'fs' + (idle ? ' idle' : '') + ' ly-' + ly} ref={root} tabIndex={-1} role="dialog" aria-label="Vollbild-Player" aria-modal="true">
      <Backdrop t={t} />
      <div className="fs-top">
        <button className="fs-x" onClick={onClose} aria-label="Vollbild schließen (Esc)" title="Schließen (Esc)"><X s={22} /></button>
        <div className="fs-top-r">
          {ly !== 'off' && <>
            <button className="fs-chip" onClick={() => changeSize(-2)} aria-label="Schrift kleiner" title="Schrift kleiner (−)">A−</button>
            <button className="fs-chip" onClick={() => changeSize(2)} aria-label="Schrift größer" title="Schrift größer (+)">A+</button>
            <span className="fs-off" title="Versatz der Zeilen: [ und ]">Versatz {offset > 0 ? '+' : ''}{offset.toFixed(1)} s</span>
          </>}
          <button className={'fs-chip' + (viz ? ' on' : '')} onClick={() => setViz(v => !v)} aria-pressed={viz} title="Visualizer (V)">Visualizer</button>
        </div>
      </div>

      <div className="fs-main">
        <div className="fs-art" onDoubleClick={onClose}>
          <Cover t={t} />
          <div className="fs-meta">
            <div className="fs-title" title={t.title}>{t.title}</div>
            <div className="fs-sub">
              <button className="fs-link" onClick={() => { onArtist((t.artist || '').split(',')[0].trim()); onClose() }}>{t.artist}</button>
              {t.album && <><span aria-hidden="true"> · </span><span>{t.album}</span></>}
            </div>
          </div>
        </div>
        {ly !== 'off' && <div className="fs-ly"><FullscreenLyrics t={t} size={size} offset={offset} /></div>}
        {qOpen && (
          <aside className="fs-q" aria-label="Warteschlange">
            <div className="fs-q-h"><b>Als Nächstes</b><button className="ghost" onClick={() => setQOpen(false)} aria-label="Warteschlange schließen"><X s={18} /></button></div>
            <div className="fs-q-l">
              {after.length === 0 && <div className="fs-q-e">Keine weiteren Titel.</div>}
              {p.upNext.map((x, i) => <div key={'u' + x.id + i} className="fs-qr"><img src={small(x)} alt="" /><div><b>{x.title}</b><span>{x.artist}</span></div><i>Warteschlange</i></div>)}
              {after.map((x, i) => (
                <button key={x.id + i} className="fs-qr" onClick={() => jumpTo(p.idx + 1 + i)}><img src={small(x)} alt="" /><div><b>{x.title}</b><span>{x.artist}</span></div></button>
              ))}
            </div>
          </aside>
        )}
      </div>

      {viz && ly === 'off' && !qOpen && <Viz />}

      <div className="fs-bar">
        <div className="fs-prog">
          <span className="fs-time">{fmt(tm.pos)}</span>
          <input type="range" className="fs-sl" min={0} max={Math.max(1, Math.round(tm.dur))} step={1} value={Math.round(tm.pos)} aria-label="Position" aria-valuetext={`${fmt(tm.pos)} von ${fmt(tm.dur)}`}
            style={{ '--v': pct + '%' } as React.CSSProperties} onChange={e => seek(Number(e.target.value))} />
          <span className="fs-time r">{fmt(tm.dur)}</span>
        </div>
        <div className="fs-row">
          <div className="fs-side">
            <button className={'fs-ic' + (fav ? ' on' : '')} aria-label="Gefällt mir" aria-pressed={fav} onClick={() => toggleFav(t)}><Heart s={24} /></button>
          </div>
          <div className="fs-ctl">
            <button className={'fs-ic' + (p.shuffle ? ' on' : '')} aria-label="Zufallswiedergabe" aria-pressed={p.shuffle} onClick={toggleShuffle}><Shuffle s={24} /></button>
            <button className="fs-ic lg" aria-label="Vorheriger Titel (P)" onClick={previous}><Prev s={30} /></button>
            <button className="fs-pp" aria-label={p.playing ? 'Pause' : 'Wiedergabe'} onClick={toggle}>{p.playing ? <Pause s={30} /> : <Play s={30} />}</button>
            <button className="fs-ic lg" aria-label="Nächster Titel (N)" onClick={() => next()}><Next s={30} /></button>
            <button className={'fs-ic' + (p.repeat !== 'off' ? ' on' : '')} aria-label={`Wiederholen: ${p.repeat === 'off' ? 'aus' : p.repeat === 'all' ? 'alle' : 'ein Titel'}`} onClick={cycleRepeat} style={{ position: 'relative' }}>
              <Repeat s={24} />{p.repeat === 'one' && <span className="fs-one">1</span>}
            </button>
          </div>
          <div className="fs-side r">
            <button className={'fs-ic' + (ly !== 'off' ? ' on' : '')} aria-label="Songtext (L)" aria-pressed={ly !== 'off'} onClick={() => setLy(v => (v === 'off' ? 'split' : v === 'split' ? 'full' : 'off'))}><Mic s={24} /></button>
            <button className={'fs-ic' + (qOpen ? ' on' : '')} aria-label="Warteschlange (Q)" aria-pressed={qOpen} onClick={() => setQOpen(v => !v)}><Queue s={24} /></button>
            <button className="fs-ic" aria-label={p.muted ? 'Ton an' : 'Stumm'} onClick={toggleMute}>{vol === 0 ? <Mute s={24} /> : <Vol s={24} />}</button>
            <input type="range" className="fs-sl vol" min={0} max={100} value={Math.round(vol * 100)} aria-label="Lautstärke" style={{ '--v': vol * 100 + '%' } as React.CSSProperties} onChange={e => setVolume(Number(e.target.value) / 100)} />
          </div>
        </div>
      </div>
    </div>
  )
}

// Vollbild-Lyrics: synchronisierte Zeilen, weiches Auto-Scrollen (rAF), Klick = Seek, Schrift +/-, Offset
import { useEffect, useRef, useState } from 'react'
import type { Lyrics, Track } from '../lib/types'
import { api } from '../lib/api'
import { getTime, seek } from '../lib/player'

export const LATENCY = 0.12 // Anzeige eilt der Audio-Ausgabe minimal voraus (Ausgabepuffer)

export function useLyrics(t: Track | null) {
  const [st, setSt] = useState<{ id: string; l?: Lyrics; busy: boolean }>({ id: '', busy: false })
  useEffect(() => {
    if (!t) return
    let live = true; setSt({ id: t.id, busy: true })
    api.lyrics(t).then(l => live && setSt({ id: t.id, l, busy: false })).catch(() => live && setSt({ id: t.id, l: { synced: [], plain: '' }, busy: false }))
    return () => { live = false }
  }, [t?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  return st.id === t?.id ? st : { id: '', busy: true, l: undefined }
}

export function FullscreenLyrics({ t, size, offset }: { t: Track; size: number; offset: number }) {
  const { l, busy } = useLyrics(t)
  const box = useRef<HTMLDivElement>(null)
  const lines = useRef<(HTMLDivElement | null)[]>([])
  const [act, setAct] = useState(-1)
  const actRef = useRef(-1)
  const hold = useRef(0)
  const synced = l?.synced || []

  useEffect(() => { actRef.current = -1; setAct(-1); hold.current = 0; if (box.current) box.current.scrollTop = 0 }, [t.id])

  // aktive Zeile per rAF aus der exakten Audiozeit bestimmen
  useEffect(() => {
    if (!synced.length) return
    const tick = () => {
      if (document.hidden) return
      const now = getTime() + offset + LATENCY
      let i = actRef.current
      if (i < 0 || synced[i].t > now || (synced[i + 1] && synced[i + 1].t <= now)) {
        let lo = 0, hi = synced.length - 1, r = -1
        while (lo <= hi) { const m = (lo + hi) >> 1; if (synced[m].t <= now) { r = m; lo = m + 1 } else hi = m - 1 }
        i = r
      }
      if (i !== actRef.current) { actRef.current = i; setAct(i) }
    }
    tick()
    const iv = setInterval(tick, 60)
    return () => clearInterval(iv)
  }, [synced, offset])

  // weich zentrieren (eigene Easing-Animation, damit manuelles Scrollen sauber abbrechbar ist)
  const anim = useRef(0)
  const center = (smooth = true) => {
    const b = box.current, el = lines.current[actRef.current]
    if (!b || !el) return
    const target = Math.max(0, el.offsetTop - b.clientHeight / 2 + el.offsetHeight / 2)
    cancelAnimationFrame(anim.current)
    const from = b.scrollTop, d = target - from
    if (!smooth || Math.abs(d) < 2) { b.scrollTop = target; return }
    const t0 = performance.now(), dur = Math.min(750, 300 + Math.abs(d) * 0.6)
    const step = (n: number) => {
      const k = Math.min(1, (n - t0) / dur), e = 1 - Math.pow(1 - k, 3)
      b.scrollTop = from + d * e
      if (k < 1 && performance.now() > hold.current) anim.current = requestAnimationFrame(step)
    }
    anim.current = requestAnimationFrame(step)
  }
  useEffect(() => { if (performance.now() > hold.current) center() }, [act]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { center(false) }, [size, l]) // eslint-disable-line react-hooks/exhaustive-deps

  // manuelles Scrollen: kurz pausieren, dann wieder einrasten
  useEffect(() => {
    const b = box.current; if (!b) return
    let tm: ReturnType<typeof setTimeout>
    const pause = () => { hold.current = performance.now() + 3500; cancelAnimationFrame(anim.current); clearTimeout(tm); tm = setTimeout(() => center(), 3600) }
    b.addEventListener('wheel', pause, { passive: true }); b.addEventListener('touchmove', pause, { passive: true }); b.addEventListener('pointerdown', pause)
    return () => { b.removeEventListener('wheel', pause); b.removeEventListener('touchmove', pause); b.removeEventListener('pointerdown', pause); clearTimeout(tm) }
  }, [l]) // eslint-disable-line react-hooks/exhaustive-deps

  const style = { '--ly': size + 'px' } as React.CSSProperties
  if (busy || !l) return <div className="fsl fsl-empty" style={style} aria-live="polite"><div className="fsl-note">Songtext wird gesucht …</div></div>
  if (!synced.length && !l.plain) return (
    <div className="fsl fsl-empty" style={style}><div className="fsl-note"><b>Kein Songtext gefunden</b><span>Für „{t.title}“ hat lrclib keinen Eintrag.</span></div></div>
  )
  if (!synced.length) return (
    <div className="fsl fsl-plain" style={style} ref={box} tabIndex={0} aria-label="Songtext">
      <div className="fsl-tag">Nicht synchronisiert</div>
      {l.plain.split('\n').map((s, i) => <div key={i} className="fsl-p">{s || '\u00a0'}</div>)}
    </div>
  )
  return (
    <div className="fsl" style={style} ref={box} aria-label="Songtext, synchronisiert">
      <div className="fsl-pad" />
      {synced.map((ln, i) => {
        const d = act < 0 ? Math.min(i + 1, 6) : Math.min(Math.abs(i - act), 6)
        return (
          <div key={i} ref={el => { lines.current[i] = el }} className={'fsl-l' + (i === act ? ' on' : i < act ? ' past' : '')} style={{ '--d': d } as React.CSSProperties}
            role="button" tabIndex={-1} onClick={() => seek(Math.max(0, ln.t - offset - LATENCY + 0.02))}>
            {ln.s || '♪'}
          </div>
        )
      })}
      <div className="fsl-pad" />
    </div>
  )
}

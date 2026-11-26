// Plugin-Seite: freie HTML-Seite im abgeschotteten Rahmen (sandbox ohne same-origin, eigene Content-Security-Policy).
// Die Seite spricht nur über postMessage mit der App. Welches Plugin spricht, bestimmt allein dieser Rahmen, nie die Nachricht.
import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { usePlayer, getState, getTimeState, current, play, toggle, next, previous, seek, setVolume, addToQueue, addNext } from '../lib/player'
import type { PluginInfo, Track } from '../lib/types'

const VARS = ['--bg', '--panel', '--card', '--hover', '--active', '--line', '--text', '--sub', '--dim', '--accent', '--accent-d', '--on-accent']
const themeNow = () => {
  const cs = getComputedStyle(document.documentElement); const o: Record<string, string> = {}
  for (const v of VARS) o[v] = cs.getPropertyValue(v).trim()
  o.colorScheme = document.documentElement.dataset.look === 'hell' ? 'light' : 'dark'
  o['--font'] = cs.fontFamily
  return o
}
const slim = (t: Track | null) => t && ({ id: t.id, title: t.title, artist: t.artist, album: t.album, duration: t.duration, src: t.src })
const snapshot = () => { const p = getState(), tm = getTimeState(); return { track: slim(current()), playing: p.playing, position: tm.pos, duration: tm.dur, volume: p.volume, muted: p.muted, shuffle: p.shuffle, repeat: p.repeat } }

export default function PluginPage({ pluginId, pageId }: { pluginId: string; pageId: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [p, setP] = useState<PluginInfo | null | undefined>(undefined)
  const [err, setErr] = useState('')
  const pl = usePlayer()
  const calls = useRef({ n: 0, t: 0 })
  const imgs = useRef(new Map<string, Promise<string>>())
  // Hintergrundkanal: eigenes Audio-Element, getrennt vom Player (keine Warteschlange, keine Ereignisse im Verlauf)
  const snd = useRef<{ a: HTMLAudioElement | null; held: boolean; fades: Map<HTMLAudioElement, number>; all: Set<HTMLAudioElement>; dead: boolean; gen: number }>({ a: null, held: false, fades: new Map(), all: new Set(), dead: false, gen: 0 })
  const lib = useRef<{ at: number; ids: Set<string> }>({ at: 0, ids: new Set() })

  useEffect(() => { const f = () => api.pluginList().then(l => setP(l.find(x => x.id === pluginId) || null)).catch(() => setP(null)); f(); return window.tw.on('plugins', f) }, [pluginId])
  const page = p?.pages.find(x => x.id === pageId)
  const usable = !!p && p.enabled && !p.needsApproval && !p.error && !!page
  const allow = (perm: string) => !!p && p.permissions.includes(perm)

  const level = () => { const p = getState(); return p.muted ? 0 : Math.min(1, 0.7 * Math.pow(p.volume, 1.6)) }
  const fade = (a: HTMLAudioElement, to: number, ms: number, done?: () => void) => {
    const f = snd.current.fades; const old = f.get(a); if (old) clearInterval(old)
    const from = a.volume, t0 = performance.now()
    const id = window.setInterval(() => { const k = Math.min(1, (performance.now() - t0) / ms); a.volume = Math.max(0, Math.min(1, from + (to - from) * k)); if (k >= 1) { clearInterval(id); f.delete(a); done?.() } }, 40)
    f.set(a, id)
  }
  const drop = (a: HTMLAudioElement) => { const f = snd.current.fades.get(a); if (f) clearInterval(f); snd.current.fades.delete(a); snd.current.all.delete(a); a.pause(); a.removeAttribute('src'); a.load() }
  // Wiedergabe des Benutzers wieder aufnehmen, falls wir sie angehalten haben und er inzwischen nichts anderes gestartet hat
  const release = () => { if (snd.current.held) { snd.current.held = false; if (!getState().playing) toggle() } }
  const soundStop = (fast = false) => {
    snd.current.gen++
    const a = snd.current.a; snd.current.a = null
    if (a) { if (fast) drop(a); else fade(a, 0, 500, () => drop(a)) }
    release()
  }
  const soundPlay = async (id: string, from: number) => {
    if (!/^(jf:[0-9a-f]{32}|yt:[A-Za-z0-9_-]{11})$/i.test(id)) throw new Error('Ungültige Titel-ID')
    if (Date.now() - lib.current.at > 60000) { const l = await api.library(); lib.current = { at: Date.now(), ids: new Set(l.tracks.map(t => t.id)) } }
    if (!lib.current.ids.has(id)) throw new Error('Titel nicht in der Bibliothek')
    if (snd.current.dead) throw new Error('Seite wurde verlassen')
    const gen = ++snd.current.gen
    if (!snd.current.a && getState().playing) { toggle(); snd.current.held = true }
    const a = new Audio(); a.preload = 'auto'; a.volume = 0; snd.current.all.add(a); a.src = `tw://audio/${encodeURIComponent(id)}`
    await new Promise<void>((res, rej) => {
      const to = setTimeout(() => rej(new Error('Titel konnte nicht geladen werden')), 15000)
      a.addEventListener('error', () => { clearTimeout(to); rej(new Error('Titel konnte nicht abgespielt werden')) }, { once: true })
      a.addEventListener('loadedmetadata', () => { if (from > 0 && Number.isFinite(a.duration)) a.currentTime = Math.min(from, Math.max(0, a.duration - 12)) }, { once: true })
      a.addEventListener('playing', () => { clearTimeout(to); res() }, { once: true })
      a.play().catch(e => { clearTimeout(to); rej(e) })
    }).catch(e => { drop(a); if (!snd.current.a) release(); throw e })
    if (snd.current.dead || gen !== snd.current.gen) { drop(a); if (snd.current.dead) throw new Error('Seite wurde verlassen'); return }   // inzwischen gestoppt oder durch einen neueren Titel ersetzt
    const old = snd.current.a; snd.current.a = a
    if (old) fade(old, 0, 700, () => drop(old))
    fade(a, level(), 900)
  }

  const post = (v: Record<string, unknown>) => { const w = frame.current?.contentWindow; if (w) w.postMessage({ tw: 1, ...v }, '*') }

  useEffect(() => {
    if (!usable) return
    const on = async (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return        // nur dieser Rahmen
      const m = e.data; if (!m || m.tw !== 1 || typeof m.method !== 'string' || typeof m.id !== 'number') return
      const now = Date.now(); const c = calls.current
      if (now - c.t > 1000) { c.t = now; c.n = 0 }
      const reply = (ok: boolean, value?: unknown, error?: string) => post({ id: m.id, ok, value, error })
      if (++c.n > 100) return reply(false, undefined, 'Zu viele Anfragen')
      const a: unknown[] = Array.isArray(m.args) ? m.args : []
      try {
        const need = (perm: string) => { if (!allow(perm)) throw new Error(`Berechtigung „${perm}“ fehlt im Plugin`) }
        switch (m.method) {
          case 'hello': { const r = (await api.pluginPageCall(pluginId, 'hello', [])) as { permissions: string[]; settings: unknown }; return reply(true, { ...r, theme: themeNow() }) }
          case 'player.state': need('player'); return reply(true, snapshot())
          case 'control.play': { need('control'); const l = await api.library(); const t = l.tracks.find(x => x.id === String(a[0])); if (!t) throw new Error('Titel nicht in der Bibliothek'); play([t], 0); return reply(true, true) }
          case 'control.queue': case 'control.playNext': { need('control'); const l = await api.library(); const t = l.tracks.find(x => x.id === String(a[0])); if (!t) throw new Error('Titel nicht in der Bibliothek'); m.method === 'control.queue' ? addToQueue(t) : addNext(t); return reply(true, true) }
          case 'image': {
            // Die Seite wählt nur unter Bild-IDs der Bibliothek (32 Hex-Zeichen). Die Adresse baut die App selbst, die Seite kann so nichts abfragen.
            need('library')
            const id = String(a[0]); if (!/^jf:[0-9a-f]{32}$/i.test(id)) throw new Error('Ungültige Bild-ID')
            const w = [64, 128, 300, 400, 640].find(s => s >= Number(a[1])) || 640
            const key = id + '@' + w
            let pr = imgs.current.get(key)
            if (!pr) {
              pr = fetch(`tw://img/${encodeURIComponent(id)}?w=${w}`).then(async r => {
                if (!r.ok) throw new Error('Kein Bild vorhanden')
                const b = await r.blob(); if (b.size > 700 * 1024) throw new Error('Bild ist zu groß')
                return await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(new Error('Bild nicht lesbar')); fr.readAsDataURL(b) })
              })
              imgs.current.set(key, pr)
              pr.catch(() => imgs.current.delete(key))
            }
            return reply(true, await pr)
          }
          case 'sound.play': { need('audio'); await soundPlay(String(a[0]), Math.max(0, Number(a[1]) || 0)); return reply(true, true) }
          case 'sound.stop': need('audio'); soundStop(); return reply(true, true)
          case 'control.toggle': need('control'); toggle(); return reply(true, true)
          case 'control.next': need('control'); next(); return reply(true, true)
          case 'control.previous': need('control'); previous(); return reply(true, true)
          case 'control.seek': { need('control'); const n = Number(a[0]); if (!Number.isFinite(n) || n < 0) throw new Error('Ungültige Position'); seek(n); return reply(true, true) }
          case 'control.volume': { need('control'); const n = Number(a[0]); if (!Number.isFinite(n)) throw new Error('Ungültige Lautstärke'); setVolume(Math.min(1, Math.max(0, n))); return reply(true, true) }
          default: return reply(true, await api.pluginPageCall(pluginId, m.method, a))   // Daten, Netzwerk, Speicher, Speichern: Rechte prüft der Hauptprozess
        }
      } catch (x) { reply(false, undefined, (x as Error).message) }
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [usable, pluginId, p]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { snd.current.dead = false; return () => { const s = snd.current; s.dead = true; s.gen++; for (const id of s.fades.values()) clearInterval(id); s.fades.clear(); for (const a of [...s.all]) { a.pause(); a.removeAttribute('src'); a.load() } s.all.clear(); s.a = null; if (s.held) { s.held = false; if (!getState().playing) toggle() } } }, [])
  useEffect(() => { const a = snd.current.a; if (a && !snd.current.fades.has(a)) a.volume = level() }, [pl.volume, pl.muted]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (pl.playing && snd.current.a) { snd.current.held = false; soundStop() } }, [pl.playing]) // eslint-disable-line react-hooks/exhaustive-deps
  // Wiedergabestatus und Theme an die Seite schieben
  useEffect(() => { if (usable && allow('player')) post({ push: 'player', value: snapshot() }) }, [usable, pl.playing, pl.idx, pl.volume, pl.muted, pl.shuffle, pl.repeat]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!usable || !allow('player')) return; const t = setInterval(() => post({ push: 'player', value: snapshot() }), 1000); return () => clearInterval(t) }, [usable]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!usable) return
    const push = () => post({ push: 'theme', value: themeNow() })
    const mo = new MutationObserver(push); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-look'] })
    return () => mo.disconnect()
  }, [usable]) // eslint-disable-line react-hooks/exhaustive-deps

  if (p === undefined) return <div className="empty">Lädt …</div>
  if (!p || !page) return <div className="empty">Seite nicht gefunden.</div>
  if (!p.enabled) return <div className="empty">„{p.name}“ ist ausgeschaltet.</div>
  if (p.needsApproval) return <div className="empty">„{p.name}“ wartet auf die Freigabe der Berechtigungen (Plugins).</div>
  if (p.error) return <div className="empty">{p.error}</div>
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' }}>
      {err && <div role="alert" style={{ color: '#ff7a72', padding: '8px 16px' }}>{err}</div>}
      <iframe ref={frame} title={`${p.name}: ${page.title}`} src={`twplugin://${p.id}/${page.file.split('/').map(encodeURIComponent).join('/')}`}
        sandbox="allow-scripts" referrerPolicy="no-referrer" allow="" onError={() => setErr('Seite konnte nicht geladen werden')}
        style={{ flex: 1, width: '100%', border: 0, background: 'transparent', colorScheme: 'normal' }} />
    </div>
  )
}

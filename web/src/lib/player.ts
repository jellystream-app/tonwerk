// Wiedergabe-Engine: zwei Audio-Elemente (Crossfade), Equalizer, Queue, Shuffle/Repeat, Events, Sleep-Timer, MediaSession
import { useSyncExternalStore } from 'react'
import type { Track } from './types'
import { api } from './api'

export type Repeat = 'off' | 'all' | 'one'
export const EQ_FREQS = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000]
export const EQ_PRESETS: Record<string, number[]> = {
  Flach: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], Bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0], Höhen: [0, 0, 0, 0, 0, 1, 3, 4, 5, 6],
  Vocal: [-2, -1, 0, 2, 4, 4, 2, 0, -1, -2], Rock: [4, 3, 1, -1, -2, 1, 3, 4, 4, 4], Elektro: [5, 4, 1, 0, -2, 2, 1, 3, 4, 5],
}

interface S {
  queue: Track[]; idx: number; playing: boolean; loading: boolean
  shuffle: boolean; repeat: Repeat; volume: number; muted: boolean
  upNext: Track[]; autoplay: boolean; crossfade: number; eq: number[]; eqOn: boolean
  sleepAt: number; error: string; favs: string[]; speedTick: number
}
let s: S = { queue: [], idx: -1, playing: false, loading: false, shuffle: false, repeat: 'off', volume: 0.7, muted: false, upNext: [], autoplay: true, crossfade: 0, eq: EQ_PRESETS.Flach, eqOn: false, sleepAt: 0, error: '', favs: [], speedTick: 1 }
const subs = new Set<() => void>()
const set = (p: Partial<S>) => { s = { ...s, ...p }; subs.forEach(f => f()) }
export const usePlayer = () => useSyncExternalStore(f => (subs.add(f), () => subs.delete(f)), () => s)
// Selektor-Hook: rendert nur neu, wenn sich der gewählte (primitive) Wert ändert
export const usePlayerSel = <T,>(fn: (s: S) => T): T => useSyncExternalStore(f => (subs.add(f), () => subs.delete(f)), () => fn(s))

// Zeit-Store getrennt (4x pro Sekunde): nur Fortschrittsleisten/Lyrics abonnieren ihn, nicht die ganze App
let tm = { pos: 0, dur: 0 }
const tsubs = new Set<() => void>()
const setT = (pos: number, dur: number) => { if (tm.pos === pos && tm.dur === dur) return; tm = { pos, dur }; tsubs.forEach(f => f()) }
export const useTime = () => useSyncExternalStore(f => (tsubs.add(f), () => tsubs.delete(f)), () => tm)
export const getTimeState = () => tm
export const getState = () => s
// Discord-Status: meldet Titel, Zustand und Position nur bei echten Änderungen (nicht bei jedem Zeitschritt)
let dLast = { id: '', playing: false, pos: -99 }
export function reportPresence(force = false) {
  const t = s.idx >= 0 ? s.queue[s.idx] ?? null : null
  const playing = s.playing && !!t, pos = tm.pos
  const jump = Math.abs(pos - (dLast.pos + (dLast.playing ? (Date.now() - dLastAt) / 1000 : 0))) > 3   // Sprung gegenüber dem erwarteten Verlauf
  if (!force && t && dLast.id === t.id && dLast.playing === playing && !jump) return
  dLast = { id: t ? t.id : '', playing, pos }; dLastAt = Date.now()
  api.discordState({ track: t, playing, pos, dur: tm.dur || t?.duration || 0 }).catch(() => {})
}
let dLastAt = Date.now()
export const current = (): Track | null => (s.idx >= 0 ? s.queue[s.idx] ?? null : null)

let ctx: AudioContext | null = null
let master: GainNode
let analyser: AnalyserNode | null = null
let filters: BiquadFilterNode[] = []
interface Deck { a: HTMLAudioElement; g: GainNode; t: Track | null; started: number; sent: boolean }
let decks: Deck[] = []
let active = 0
let orig: Track[] = []
let fading = false
let pre: { id: string } | null = null // Titel, der im inaktiven Deck schon geladen ist
let sleepTimer: ReturnType<typeof setTimeout> | undefined

function init() {
  if (ctx) return
  ctx = new AudioContext()
  master = ctx.createGain()
  analyser = ctx.createAnalyser(); analyser.fftSize = 128; analyser.smoothingTimeConstant = 0.82; master.connect(analyser)
  filters = EQ_FREQS.map((f, i) => { const b = ctx!.createBiquadFilter(); b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking'; b.frequency.value = f; b.Q.value = 1.1; return b })
  let prev: AudioNode = master
  for (const f of filters) { prev.connect(f); prev = f }
  prev.connect(ctx.destination)
  decks = [0, 1].map(() => {
    const a = new Audio(); a.crossOrigin = 'anonymous'; a.preload = 'auto'
    const g = ctx!.createGain(); ctx!.createMediaElementSource(a).connect(g); g.connect(master)
    return { a, g, t: null, started: 0, sent: false }
  })
  decks.forEach((d, i) => {
    d.a.addEventListener('timeupdate', () => { if (i === active) onTime(d) })
    d.a.addEventListener('ended', () => { if (i === active) onEnded() })
    d.a.addEventListener('error', () => { if (i === active && d.t) { set({ error: `Fehler bei „${d.t.title}“`, loading: false, playing: false }); setTimeout(() => reportPresence(true), 30); setTimeout(() => s.playing === false && next(true), 1200) } })
    d.a.addEventListener('playing', () => { if (i === active) { set({ loading: false, playing: true }); setTimeout(() => reportPresence(true), 60); setTimeout(preloadNext, 400) } })
    d.a.addEventListener('waiting', () => { if (i === active) set({ loading: true }) })
  })
  applyVol(); applyEq()
  setupMediaSession()
}

function applyVol() { if (master) master.gain.value = s.muted ? 0 : Math.pow(s.volume, 1.6) }
function applyEq() { filters.forEach((f, i) => { f.gain.value = s.eqOn ? s.eq[i] : 0 }) }

function onTime(d: Deck) {
  if (d === decks[active]) setTimeout(() => reportPresence(), 0)
  const a = d.a
  setT(a.currentTime, a.duration || d.t?.duration || 0)
  const rem = (a.duration || 0) - a.currentTime
  if (s.crossfade > 0 && !fading && rem > 0 && rem <= s.crossfade && s.repeat !== 'one' && peekNext()) crossfadeToNext()
  if (navigator.mediaSession && Math.floor(a.currentTime) % 5 === 0 && a.duration) try { navigator.mediaSession.setPositionState({ duration: a.duration, position: Math.min(a.currentTime, a.duration), playbackRate: 1 }) } catch { /* ignorieren */ }
}

function report(d: Deck, type: 'skip' | 'complete') {
  if (!d || !d.t || d.sent) return
  d.sent = true
  const pos = d.a.currentTime
  if (type === 'skip' && pos < 5) return
  api.event(d.t, type === 'skip' && pos < 30 ? 'skip' : type === 'skip' ? 'partial' : 'complete', pos, d.a.duration || d.t.duration).catch(() => {})
}

function load(d: Deck, t: Track) {
  d.t = t; d.sent = false; d.started = Date.now()
  d.a.src = `tw://audio/${encodeURIComponent(t.id)}`
  d.a.load()
}

// Cover für die Medien-Sitzung des Systems (Widgets, Sperrbildschirm, Mediatasten-Anzeige). Das System kann keine tw://-Adressen laden,
// deshalb wird das Bild einmal geholt und als data:-Adresse übergeben. Chromium legt daraus selbst eine Datei an und reicht sie weiter.
const sysArt = new Map<string, Promise<string>>()
function systemArt(t: Track): Promise<string> {
  const key = t.coverUrl ? 'u:' + t.coverUrl : 'i:' + t.cover
  let p = sysArt.get(key)
  if (!p) {
    const urls = [t.cover && `tw://img/${encodeURIComponent(t.cover)}?w=512`, t.coverUrl && `tw://img/url:${encodeURIComponent(t.coverUrl)}?w=512`, t.albumArtist && `tw://img/art:${encodeURIComponent(t.albumArtist)}?w=512`].filter(Boolean) as string[]
    p = (async () => {
      for (const u of urls) {
        try {
          const r = await fetch(u); if (!r.ok) continue
          const b = await r.blob(); if (b.size < 200 || b.size > 1.5 * 1024 * 1024 || !/^image\//.test(b.type)) continue
          return await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(new Error('lesen')); fr.readAsDataURL(b) })
        } catch { /* nächste Quelle */ }
      }
      return ''
    })()
    sysArt.set(key, p); if (sysArt.size > 40) sysArt.delete(sysArt.keys().next().value as string)
    p.then(v => { if (!v) sysArt.delete(key) })                           // Misserfolge nicht merken: beim nächsten Mal erneut versuchen
  }
  return p
}
let metaSeq = 0
function setMeta(t: Track) {
  api.playing(t).catch(() => {})
  if (!navigator.mediaSession) return
  const my = ++metaSeq
  navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album })      // sofort ohne Bild, damit Titel nie warten
  systemArt(t).then(src => {
    if (!src || my !== metaSeq || !navigator.mediaSession) return                                              // inzwischen ein anderer Titel
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album, artwork: [{ src, sizes: '512x512', type: src.slice(5, src.indexOf(';')) || 'image/png' }] })
  }).catch(() => {})
}

// Nächsten Titel im inaktiven Deck vorladen (Gapless) und die Stream-URLs der folgenden YouTube-Titel im Hintergrund auflösen
function preloadNext() {
  if (!decks.length || fading) return
  const ahead = s.queue.slice(s.idx + 1, s.idx + 4); const ups = s.upNext.slice(0, 2)
  const ids = [...ups, ...ahead].map(t => t.id); if (ids.length) api.prefetch(ids).catch(() => {})
  const t = s.repeat === 'one' ? null : peekNext(); const o = decks[1 - active]
  if (!t || t.id === decks[active].t?.id) { if (pre) { o.a.pause(); o.a.removeAttribute('src'); o.t = null; pre = null } return }
  if (pre?.id === t.id && o.t?.id === t.id) return
  o.a.pause(); o.g.gain.cancelScheduledValues(0); o.g.gain.value = 1; load(o, t); pre = { id: t.id }
}
const refreshPre = () => setTimeout(preloadNext, 0)

function peekNext(): Track | null {
  if (s.upNext.length) return s.upNext[0]
  if (s.repeat === 'one') return s.queue[s.idx] ?? null
  if (s.idx + 1 < s.queue.length) return s.queue[s.idx + 1]
  if (s.repeat === 'all' && s.queue.length) return s.queue[0]
  return null
}

function advance(): Track | null {
  if (s.upNext.length) { const [t, ...rest] = s.upNext; set({ upNext: rest }); const q = s.queue.slice(); q.splice(s.idx + 1, 0, t); set({ queue: q, idx: s.idx + 1 }); return t }
  if (s.idx + 1 < s.queue.length) { set({ idx: s.idx + 1 }); return s.queue[s.idx] }
  if (s.repeat === 'all' && s.queue.length) { set({ idx: 0 }); return s.queue[0] }
  return null
}

function crossfadeToNext() {
  const from = decks[active]
  const t = advance(); if (!t) return
  fading = true
  report(from, 'complete')
  const to = decks[1 - active]
  if (!(pre?.id === t.id && to.t?.id === t.id && !to.a.error)) load(to, t)
  else { to.sent = false; to.started = Date.now() }
  pre = null; setMeta(t)
  const now = ctx!.currentTime, dur = Math.max(1, s.crossfade)
  to.g.gain.cancelScheduledValues(now); to.g.gain.setValueAtTime(0, now); to.g.gain.linearRampToValueAtTime(1, now + dur)
  from.g.gain.cancelScheduledValues(now); from.g.gain.setValueAtTime(from.g.gain.value, now); from.g.gain.linearRampToValueAtTime(0, now + dur)
  to.a.play().catch(() => {})
  active = 1 - active
  setT(0, t.duration)
  setTimeout(() => { from.a.pause(); fading = false; from.g.gain.value = 1 }, dur * 1000 + 200)
  prefetchAutoplay()
}

async function onEnded() {
  const d = decks[active]
  report(d, 'complete')
  if (fading) return
  if (s.repeat === 'one') { d.a.currentTime = 0; d.sent = false; d.a.play(); return }
  const t = advance()
  if (t) return playLoaded(t)
  if (s.autoplay && d.t) {
    const more = await api.radio(d.t.id).catch(() => [] as Track[])
    const seen = new Set(s.queue.map(x => x.id))
    const add = more.filter(x => !seen.has(x.id))
    if (add.length) { set({ queue: [...s.queue, ...add] }); const n = advance(); if (n) return playLoaded(n) }
  }
  set({ playing: false }); setTimeout(() => reportPresence(true), 30)
}

let autoBusy = false
async function prefetchAutoplay() {
  if (!s.autoplay || autoBusy || s.queue.length - s.idx > 2 || s.repeat !== 'off') return
  const t = current(); if (!t) return
  autoBusy = true
  try {
    const more = await api.radio(t.id); const seen = new Set(s.queue.map(x => x.id))
    const add = more.filter(x => !seen.has(x.id))
    if (add.length) set({ queue: [...s.queue, ...add] })
  } catch { /* offline */ } finally { autoBusy = false }
}

function playLoaded(t: Track) {
  init(); ctx!.resume()
  fading = false
  const o = decks[1 - active]
  if (pre?.id === t.id && o.t?.id === t.id && !o.a.error) { // Titel ist schon vorgeladen: Deck tauschen, sofort starten
    decks[active].a.pause(); active = 1 - active; pre = null
    o.g.gain.cancelScheduledValues(0); o.g.gain.value = 1; o.sent = false; o.started = Date.now()
    setMeta(t); set({ loading: true, error: '' }); setT(0, t.duration)
    o.a.play().catch(e => set({ error: String(e.message), loading: false }))
    if (t.src === 'jf') api.jfStart(t.id).catch(() => {})
    prefetchAutoplay(); return
  }
  const d = decks[active]
  o.a.pause(); pre = null
  d.g.gain.cancelScheduledValues(0); d.g.gain.value = 1
  load(d, t); setMeta(t)
  set({ loading: true, error: '' }); setT(0, t.duration)
  d.a.play().catch(e => set({ error: String(e.message), loading: false }))
  if (t.src === 'jf') api.jfStart(t.id).catch(() => {})
  prefetchAutoplay()
}

export function play(tracks: Track[], index = 0) {
  init()
  const d = decks[active]; if (d.t && d.a.currentTime > 0) report(d, 'skip')
  orig = tracks.slice()
  let q = tracks.slice(), i = index
  if (s.shuffle) { const cur = q[i]; const rest = q.filter((_, k) => k !== i); shuffleArr(rest); q = [cur, ...rest]; i = 0 }
  set({ queue: q, idx: i, upNext: [] })
  playLoaded(q[i])
}
export function playOne(t: Track) { play([t], 0) }
export function toggle() {
  init(); const d = decks[active]
  if (!d.t) { if (s.queue.length) playLoaded(s.queue[Math.max(0, s.idx)]); return }
  if (d.a.paused) { ctx!.resume(); d.a.play(); set({ playing: true }) } else { d.a.pause(); set({ playing: false }) }
  setTimeout(() => reportPresence(true), 30)
}
export function next(auto = false) {
  const d = decks[active]
  if (!auto) report(d, 'skip')
  if (s.repeat === 'one' && !auto) set({ repeat: 'all' })
  const t = advance()
  if (t) playLoaded(t)
  else if (s.autoplay && d.t) onEnded()
}
export function previous() {
  const d = decks[active]
  if (d.a.currentTime > 3 || s.idx <= 0) { d.a.currentTime = 0; return }
  report(d, 'skip'); set({ idx: s.idx - 1 }); playLoaded(s.queue[s.idx])
}
export function seek(sec: number) { const d = decks[active]; if (d.t) { d.a.currentTime = sec; setT(sec, tm.dur); setTimeout(() => reportPresence(true), 30) } }
const DEFAULT_VOL = 0.7
// Lautstaerke 0 = stumm, aber die letzte hoerbare Lautstaerke bleibt gemerkt (Entmuten stellt sie exakt wieder her).
export function setVolume(v: number) {
  const nv = Math.min(1, Math.max(0, v))
  if (nv <= 0.001) set({ muted: true }) // Slider auf 0: volume nicht ueberschreiben
  else { set({ volume: nv, muted: false }); api.setKv('volume', nv) }
  applyVol()
}
export function toggleMute() {
  if (s.muted) set({ muted: false, volume: s.volume > 0.001 ? s.volume : DEFAULT_VOL })
  else set({ muted: true })
  if (!s.muted) api.setKv('volume', s.volume)
  applyVol()
}
function shuffleArr<T>(a: T[]) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } }
export function toggleShuffle() {
  const on = !s.shuffle
  if (s.idx >= 0) {
    const cur = s.queue[s.idx]
    if (on) { const rest = s.queue.slice(s.idx + 1); shuffleArr(rest); set({ queue: [...s.queue.slice(0, s.idx + 1), ...rest] }) }
    else if (orig.length) { const i = orig.findIndex(t => t.id === cur.id); if (i >= 0) set({ queue: orig.slice(), idx: i }) }
  }
  set({ shuffle: on }); api.setKv('shuffle', on); refreshPre()
}
export function cycleRepeat() { const r: Repeat = s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off'; set({ repeat: r }); api.setKv('repeat', r); refreshPre() }
export function addNext(t: Track) { set({ upNext: [t, ...s.upNext] }); refreshPre() }
export function addToQueue(t: Track) { set({ upNext: [...s.upNext, t] }); refreshPre() }
export function removeUpNext(i: number) { set({ upNext: s.upNext.filter((_, k) => k !== i) }); refreshPre() }
export function jumpTo(i: number) { const d = decks[active]; if (d.t) report(d, 'skip'); set({ idx: i }); playLoaded(s.queue[i]) }
export function setCrossfade(n: number) { set({ crossfade: n }); api.setKv('crossfade', n) }
export function setAutoplay(b: boolean) { set({ autoplay: b }); api.setKv('autoplay', b) }
export function setEq(eq: number[], on = s.eqOn) { set({ eq, eqOn: on }); applyEq(); api.setKv('eq', { eq, on }) }
export function setSleep(min: number) {
  clearTimeout(sleepTimer)
  if (!min) return set({ sleepAt: 0 })
  set({ sleepAt: Date.now() + min * 60000 })
  sleepTimer = setTimeout(() => { const d = decks[active]; if (d && !d.a.paused) { fadeOutPause() } set({ sleepAt: 0 }) }, min * 60000)
}
function fadeOutPause() {
  const d = decks[active]; const now = ctx!.currentTime
  d.g.gain.cancelScheduledValues(now); d.g.gain.setValueAtTime(d.g.gain.value, now); d.g.gain.linearRampToValueAtTime(0, now + 4)
  setTimeout(() => { d.a.pause(); d.g.gain.value = 1; set({ playing: false }); reportPresence(true) }, 4200)
}
export async function toggleFav(t: Track) {
  const on = !s.favs.includes(t.id)
  set({ favs: await api.fav(t, on) })
}

function setupMediaSession() {
  const m = navigator.mediaSession; if (!m) return
  m.setActionHandler('play', toggle); m.setActionHandler('pause', toggle)
  m.setActionHandler('nexttrack', () => next()); m.setActionHandler('previoustrack', previous)
  m.setActionHandler('seekto', e => { if (e.seekTime != null) seek(e.seekTime) })
}

export async function restore() {
  const [vol, sh, rp, cf, ap, eq, favs, last] = await Promise.all([
    api.kv('volume', 0.7), api.kv('shuffle', false), api.kv('repeat', 'off'), api.kv('crossfade', 0), api.kv('autoplay', true),
    api.kv<{ eq: number[]; on: boolean }>('eq', { eq: EQ_PRESETS.Flach, on: false }), api.favs(), api.kv<{ queue: Track[]; idx: number; pos: number } | null>('lastQueue', null),
  ])
  set({ volume: vol > 0.001 ? vol : DEFAULT_VOL, shuffle: sh, repeat: rp as Repeat, crossfade: cf, autoplay: ap, eq: eq.eq, eqOn: eq.on, favs })
  if (last && last.queue.length) { set({ queue: last.queue, idx: last.idx }); setT(last.pos, last.queue[last.idx]?.duration || 0) }
  window.tw.on('media', (a: string) => { if (a === 'playpause') toggle(); else if (a === 'next') next(); else if (a === 'previous') previous() })
  setInterval(() => { if (s.queue.length) api.setKv('lastQueue', { queue: s.queue.slice(Math.max(0, s.idx - 5), s.idx + 60), idx: Math.min(s.idx, 5), pos: tm.pos }) }, 8000)
}

// Fullscreen-Helfer: Analyser für Visualizer, exakte Zeit der aktiven Deck (für Lyrics, genauer als timeupdate)
export const getAnalyser = () => analyser
export const getTime = () => (decks[active] ? decks[active].a.currentTime : tm.pos)

// Warteschlange: Eintrag verschieben (Drag & Drop) – Indizes relativ zu queue
export function moveQueue(from: number, to: number) {
  if (from === to || from < 0 || to < 0 || from >= s.queue.length || to >= s.queue.length) return
  const q = s.queue.slice(); const cur = q[s.idx]; const [it] = q.splice(from, 1); q.splice(to, 0, it)
  set({ queue: q, idx: Math.max(0, q.indexOf(cur)) }); refreshPre()
}
export function moveUpNext(from: number, to: number) {
  if (from === to || to < 0 || to >= s.upNext.length) return
  const u = s.upNext.slice(); const [it] = u.splice(from, 1); u.splice(to, 0, it); set({ upNext: u }); refreshPre()
}
export function clearUpNext() { set({ upNext: [] }) }
export function setSpeed(r: number) { init(); decks.forEach(d => { d.a.playbackRate = r; d.a.preservesPitch = true }); speed = r; set({ speedTick: r }) }
export let speed = 1

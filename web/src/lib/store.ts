// UI-Zustand: Downloads (Fortschritt), Toast, Navigation
import { useSyncExternalStore } from 'react'
import type { Track, DlState, Library } from './types'
import { api } from './api'

let dl: Record<string, DlState> = {}
const subs = new Set<() => void>()
const emit = () => subs.forEach(f => f())
export const useDl = () => useSyncExternalStore(f => (subs.add(f), () => subs.delete(f)), () => dl)

let toastFn: (m: string) => void = () => {}
export const bindToast = (f: (m: string) => void) => { toastFn = f }
export const toast = (m: string) => toastFn(m)

export async function startDl(t: Track) {
  const r = await api.dl(t).catch(e => ({ ok: false, reason: e.message }))
  if (!r.ok) toast(r.reason || 'Fehler')
  else toast(`„${t.title}“ in der Download-Warteschlange`)
}
export async function initDl() {
  dl = await api.dlState(); emit()
  api.syncCheck().then(r => { if (!r.ok) toast('Downloads können nicht nach Jellyfin hochgeladen werden: ' + (r.reason || 'Server nicht erreichbar')) }).catch(() => {})
  window.tw.on('dl', (tid: string, s: DlState) => { dl = { ...dl, [tid]: s }; emit(); if (s.status === 'Fehler') toast(s.error || 'Download fehlgeschlagen') })
}

// Bibliothek im App-Zustand aktualisieren (nach Playlist anlegen, umbenennen, löschen)
let libFn: (l: Library) => void = () => {}
export const bindLib = (f: (l: Library) => void) => { libFn = f }
export async function reloadLib() { libFn(await api.library()) }

// Bezeichnung für Downloads in der Liste
const names = new Map<string, string>()
export const rememberName = (t: Track) => names.set(t.id, `${t.title} – ${t.artist}`)
export const dlName = (id: string) => names.get(id) || id.replace(/^yt:/, 'YouTube ')

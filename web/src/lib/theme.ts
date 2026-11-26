// Theme-System: Look, Akzent (fest oder dynamisch aus dem Cover), Dichte. Alles per CSS-Variablen, gespeichert in kv.
import { useSyncExternalStore } from 'react'
import { api } from './api'

export type Look = 'aurora' | 'graphit' | 'oled' | 'hell'
export type Density = 'luftig' | 'kompakt'
export interface ThemeState { look: Look; accent: string; dynamic: boolean; density: Density }
export const ACCENTS: [string, string][] = [['Mint', '#3df5a7'], ['Violett', '#a78bfa'], ['Rosa', '#ff6fb1'], ['Orange', '#ff9a4d'], ['Blau', '#5ab0ff'], ['Gelb', '#ffd84d']]
export const LOOKS: [Look, string][] = [['aurora', 'Aurora'], ['graphit', 'Graphit'], ['oled', 'OLED'], ['hell', 'Hell']]

let st: ThemeState = { look: 'aurora', accent: '#3df5a7', dynamic: true, density: 'luftig' }
const subs = new Set<() => void>()
export const useTheme = () => useSyncExternalStore(f => (subs.add(f), () => subs.delete(f)), () => st)

let dyn = ''
function paint() {
  const r = document.documentElement
  r.dataset.look = st.look; r.dataset.density = st.density
  const a = st.dynamic && dyn ? dyn : st.accent
  r.style.setProperty('--accent', a)
  r.style.setProperty('--accent-d', `color-mix(in srgb, ${a} 82%, #fff)`)
  r.style.setProperty('--on-accent', luma(a) > 0.55 ? '#06120c' : '#fff')
}
export function setTheme(p: Partial<ThemeState>) { st = { ...st, ...p }; paint(); subs.forEach(f => f()); api.setKv('theme', st) }
export async function loadTheme() {
  const v = await api.kv<Partial<ThemeState>>('theme', {}).catch(() => ({}))
  st = { ...st, ...v }; paint(); subs.forEach(f => f())
}

function luma(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim()); if (!m) return 0.5
  const n = parseInt(m[1], 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
}

// Lebendige Akzentfarbe aus Cover (kleines Bild, gewichtet nach Sättigung), hell genug für dunkle Flächen
const cache = new Map<string, string>()
export function coverAccent(src: string): Promise<string> {
  const hit = cache.get(src); if (hit) return Promise.resolve(hit)
  return new Promise(res => {
    const im = new Image(); im.crossOrigin = 'anonymous'
    im.onload = () => {
      try {
        const cv = document.createElement('canvas'); cv.width = cv.height = 24
        const x = cv.getContext('2d', { willReadFrequently: true })!; x.drawImage(im, 0, 0, 24, 24)
        const d = x.getImageData(0, 0, 24, 24).data
        let r = 0, g = 0, b = 0, w = 0
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2])
          const sat = mx ? (mx - mn) / mx : 0; const wt = sat * sat * (mx / 255) + 0.01
          r += d[i] * wt; g += d[i + 1] * wt; b += d[i + 2] * wt; w += wt
        }
        r /= w; g /= w; b /= w
        const mx = Math.max(r, g, b), k = mx < 150 ? 150 / Math.max(mx, 1) : 1 // zu dunkel -> aufhellen
        const c = `rgb(${Math.min(255, Math.round(r * k))},${Math.min(255, Math.round(g * k))},${Math.min(255, Math.round(b * k))})`
        cache.set(src, c); res(c)
      } catch { res('') }
    }
    im.onerror = () => res('')
    im.src = src
  })
}
export async function setDynamicFrom(src: string) {
  if (!src) { dyn = ''; paint(); return }
  const c = await coverAccent(src); dyn = c; paint()
}

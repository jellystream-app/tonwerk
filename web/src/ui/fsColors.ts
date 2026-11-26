// Farbextraktion aus dem Cover (Canvas 32x32, Hue-Buckets) -> drei ruhige Verlaufsfarben
export type Cols = [string, string, string]
const FALLBACK: Cols = ['#2a3a4a', '#1d2733', '#0d1218']
const cache = new Map<string, Cols>()

function hsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn
  if (!d) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}
const css = (h: number, s: number, l: number) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`
const cl = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

export function extract(src: string): Promise<Cols> {
  const hit = cache.get(src); if (hit) return Promise.resolve(hit)
  return new Promise(res => {
    const img = new Image(); img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 32
        const x = c.getContext('2d', { willReadFrequently: true })!
        x.drawImage(img, 0, 0, 32, 32)
        const d = x.getImageData(0, 0, 32, 32).data
        const B = Array.from({ length: 12 }, () => ({ w: 0, h: 0, hx: 0, hy: 0, s: 0, n: 0 }))
        let al = 0
        for (let i = 0; i < d.length; i += 4) {
          const [h, s, l] = hsl(d[i], d[i + 1], d[i + 2]); al += l
          const w = s * (1 - Math.abs(l - 0.5) * 1.6) + 0.02
          const b = B[Math.floor(h / 30) % 12]
          b.w += w; b.hx += Math.cos(h * Math.PI / 180) * w; b.hy += Math.sin(h * Math.PI / 180) * w; b.s += s * w; b.n++
        }
        const top = B.map((b, i) => ({ ...b, i })).filter(b => b.n).sort((a, b) => b.w - a.w)
        const hue = (b: typeof top[0]) => ((Math.atan2(b.hy, b.hx) * 180 / Math.PI) + 360) % 360
        const pick: typeof top = []
        for (const b of top) { if (pick.every(p => { const dh = Math.abs(hue(p) - hue(b)); return Math.min(dh, 360 - dh) > 35 })) pick.push(b); if (pick.length === 3) break }
        const gray = al / 1024 // fast farblose Cover: neutrales Grau
        let out: Cols
        if (!pick.length || top[0].s / top[0].w < 0.12) { const l = cl(gray * 0.5, 0.12, 0.32); out = [css(215, 0.1, l + 0.1), css(215, 0.08, l), css(215, 0.06, 0.07)] }
        else {
          const p0 = pick[0], p1 = pick[1] || p0, p2 = pick[2] || p1
          const sat = (b: typeof p0) => cl(b.s / b.w, 0.3, 0.72)
          out = [css(hue(p0), sat(p0), 0.4), css(hue(p1), sat(p1) * 0.9, 0.3), css(hue(p2), sat(p2) * 0.8, 0.2)]
        }
        cache.set(src, out); res(out)
      } catch { res(FALLBACK) }
    }
    img.onerror = () => res(FALLBACK)
    img.src = src
  })
}

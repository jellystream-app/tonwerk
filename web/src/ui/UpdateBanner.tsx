import { useEffect, useState } from 'react'
import { api, type AutoUpdate } from '../lib/api'

// Hinweis unten rechts: erscheint, sobald eine neue Version heruntergeladen ist
export function useAutoUpdate() {
  const [st, setSt] = useState<AutoUpdate | null>(null)
  useEffect(() => {
    api.autoUpdateState().then(setSt).catch(() => {})
    return window.tw.on('autoupdate', (s: AutoUpdate) => setSt(s))
  }, [])
  return st
}

export default function UpdateBanner() {
  const st = useAutoUpdate()
  const [later, setLater] = useState('')
  if (!st || st.state !== 'ready' || later === st.latest) return null
  return <div role="alertdialog" aria-label="Update bereit" style={{ position: 'fixed', right: 20, bottom: 112, zIndex: 70, width: 320, padding: 16, background: 'var(--pop, var(--card))', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 10, boxShadow: '0 8px 28px rgba(0,0,0,.35)' }}>
    <div style={{ fontWeight: 800, marginBottom: 4 }}>Tonwerk {st.latest} ist bereit</div>
    <div style={{ fontSize: 13, opacity: .75, marginBottom: 12 }}>Die neue Version ist heruntergeladen. Zum Installieren startet Tonwerk neu.</div>
    <div style={{ display: 'flex', gap: 8 }}>
      <button className="chip on" style={{ borderRadius: 8 }} onClick={() => api.autoUpdateInstall().catch(() => {})}>Jetzt neu starten und installieren</button>
      <button className="chip" style={{ borderRadius: 8 }} onClick={() => setLater(st.latest)}>Später</button>
    </div>
  </div>
}

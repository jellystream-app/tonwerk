// Einrichtung: Server, Anmeldung, Speicherort
import { useState } from 'react'
import { api } from '../lib/api'
import { toast, reloadLib } from '../lib/store'

type Step = 'server' | 'login' | 'storage' | 'fertig'
export default function SetupView({ done, only }: { done: () => void; only?: 'storage' }) {
  const [step, setStep] = useState<Step>(only === 'storage' ? 'storage' : 'server')
  const [url, setUrl] = useState(''); const [srv, setSrv] = useState<{ url: string; name: string; version: string } | null>(null)
  const [user, setUser] = useState(''); const [pass, setPass] = useState('')
  const [who, setWho] = useState('')
  const [mode, setMode] = useState<'local' | 'dir' | 'ssh' | 'off'>('local'); const [dir, setDir] = useState('')
  const [host, setHost] = useState(''); const [key, setKey] = useState(''); const [rdir, setRdir] = useState('/media/musik')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(''); try { await f() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }

  const probe = () => run(async () => { const s = await api.setupProbe(url.trim()); setSrv(s); setStep('login') })
  const login = () => run(async () => { const r = await api.setupLogin(srv!.url, user.trim(), pass); setPass(''); setWho(r.user); setStep('storage') })
  const storage = () => run(async () => {
    if (mode === 'dir' && !dir) throw new Error('Bitte einen Ordner wählen')
    if (mode === 'ssh' && (!host.trim() || !key)) throw new Error('Server und Schlüsseldatei angeben')
    await api.setupStorage(mode, mode === 'ssh' ? { host, key, dir: rdir } : { dir })
    if (only === 'storage') { toast('Speicherziel gespeichert'); return done() }
    await reloadLib().catch(() => {}); setStep('fertig')
  })
  const names: Step[] = ['server', 'login', 'storage', 'fertig']; const idx = names.indexOf(step)

  return (
    <div className="main-in">
      <h1 style={{ fontSize: 30, fontWeight: 800, padding: '24px 0 4px', letterSpacing: '-.03em' }}>{only ? 'Speicherziel' : 'Einrichtung'}</h1>
      {!only && <div style={{ color: 'var(--sub)', padding: '0 0 20px' }}>Schritt {idx + 1} von 4</div>}
      <form style={{ maxWidth: 480, display: 'grid', gap: 12 }} onSubmit={e => { e.preventDefault(); if (busy) return; step === 'server' ? probe() : step === 'login' ? login() : step === 'storage' ? storage() : done() }}>
        {step === 'server' && <>
          <label className="lbl">Jellyfin-Adresse<input className="sel" autoFocus value={url} onChange={e => setUrl(e.target.value)} placeholder="https://jellyfin.example.org" style={{ userSelect: 'text' }} /></label>
          <div style={{ display: 'flex', gap: 12 }}><button className="pill" type="submit" disabled={busy || !url.trim()}>{busy ? 'Prüfe …' : 'Weiter'}</button><button type="button" className="chip" onClick={() => { api.setKv('setupSkipped', true); done() }}>Später</button></div>
        </>}
        {step === 'login' && <>
          <div>{srv?.name} <span style={{ color: 'var(--sub)' }}>{srv?.version}</span></div>
          <label className="lbl">Benutzername<input className="sel" autoFocus value={user} onChange={e => setUser(e.target.value)} autoComplete="username" style={{ userSelect: 'text' }} /></label>
          <label className="lbl">Passwort<input className="sel" type="password" value={pass} onChange={e => setPass(e.target.value)} autoComplete="current-password" style={{ userSelect: 'text' }} /></label>
          <div style={{ display: 'flex', gap: 12 }}><button className="pill" type="submit" disabled={busy || !user.trim()}>{busy ? 'Melde an …' : 'Anmelden'}</button><button type="button" className="chip" onClick={() => setStep('server')}>Zurück</button></div>
        </>}
        {step === 'storage' && <>
          {who && <div>Angemeldet als {who}</div>}
          <div role="radiogroup" aria-label="Speicherort für Downloads" style={{ display: 'grid', gap: 8 }}>
            {([['local', 'Lokaler Musikordner'], ['dir', 'Ordner wählen (z. B. eingebundener Server)'], ['ssh', 'Server per SSH'], ['off', 'Keine Downloads']] as const).map(([k, l]) => <label key={k} style={{ display: 'flex', gap: 10, alignItems: 'center' }}><input type="radio" name="mode" checked={mode === k} onChange={() => setMode(k)} />{l}</label>)}
          </div>
          {mode === 'dir' && <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><button type="button" className="chip" onClick={() => api.pickDir().then(d => d && setDir(d))}>Ordner wählen</button><span style={{ color: 'var(--sub)', userSelect: 'text', wordBreak: 'break-all' }}>{dir}</span></div>}
          {mode === 'ssh' && <>
            <label className="lbl">Server<input className="sel" value={host} onChange={e => setHost(e.target.value)} placeholder="benutzer@server.example.org" style={{ userSelect: 'text' }} /></label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><button type="button" className="chip" onClick={() => api.pickFile().then(f => f && setKey(f))}>Schlüsseldatei wählen</button><span style={{ color: 'var(--sub)', userSelect: 'text', wordBreak: 'break-all' }}>{key}</span></div>
            <label className="lbl">Zielordner auf dem Server<input className="sel" value={rdir} onChange={e => setRdir(e.target.value)} placeholder="/media/musik" style={{ userSelect: 'text' }} /></label>
          </>}
          <div style={{ display: 'flex', gap: 12 }}><button className="pill" type="submit" disabled={busy}>{busy ? (mode === 'ssh' ? 'Teste Verbindung …' : 'Lade Bibliothek …') : only === 'storage' ? 'Speichern' : 'Fertig'}</button>{only === 'storage' && <button type="button" className="chip" onClick={done}>Abbrechen</button>}</div>
        </>}
        {step === 'fertig' && <button className="pill" type="submit" style={{ width: 'fit-content' }} onClick={() => toast('Bibliothek wird geladen')}>Starten</button>}
        {err && <div role="alert" style={{ color: '#ff7a72' }}>{err}</div>}
      </form>
    </div>
  )
}

// Plugins: installiert, Marktplatz, Quellen. Die Installation wird auf der Seite bestätigt (kein Popup).
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { toast } from '../lib/store'
import type { PluginInfo, PluginStage, MarketEntry } from '../lib/types'

type Tab = 'Installiert' | 'Marktplatz' | 'Quellen'
const PERM_TEXT: Record<string, string> = {
  library: 'Liest deine Bibliothek (Titel, Alben, Künstler, Playlists)',
  history: 'Liest deinen Hörverlauf',
  player: 'Sieht, was gerade läuft',
  control: 'Steuert die Wiedergabe (abspielen, pausieren, Lautstärke)',
  audio: 'Spielt Musik aus deiner Bibliothek im Hintergrund (pausiert deine Wiedergabe währenddessen)',
}
const permText = (p: string) => PERM_TEXT[p] ? PERM_TEXT[p] : p === 'events' ? 'Sieht, was du hörst (Titel, Dauer, Favoriten)' : p === 'lyrics' ? 'Liefert Songtexte' : p === 'source' ? 'Liefert eigene Musikquellen' : p.startsWith('network:') ? `Darf mit ${p.slice(8)} kommunizieren` : p

function Perms({ list }: { list: string[] }) {
  if (!list.length) return <div style={{ color: 'var(--sub)' }}>Keine Berechtigungen</div>
  return <ul style={{ margin: '4px 0 0 18px', lineHeight: 1.7 }}>{list.map(p => <li key={p}>{permText(p)}</li>)}</ul>
}

function Review({ s, onDone }: { s: PluginStage; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const m = s.manifest
  const go = async () => { setBusy(true); try { await api.pluginInstall(s.token); toast(`„${m.name}“ installiert`); onDone() } catch (e) { toast((e as Error).message) } finally { setBusy(false) } }
  return (
    <div style={{ borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)', padding: '20px 0', margin: '8px 0 20px', maxWidth: 760 }}>
      <h2 className="sec" style={{ margin: 0 }}>{m.name} <small>{m.version}{s.installedVersion ? ` (installiert: ${s.installedVersion})` : ''}</small></h2>
      <div style={{ color: 'var(--sub)', padding: '6px 0' }}>{[m.author, m.license, s.origin].filter(Boolean).join(' · ')}</div>
      {m.description && <div style={{ padding: '4px 0 8px' }}>{m.description}</div>}
      <Perms list={m.permissions} />
      <div style={{ color: 'var(--dim)', fontSize: 12, padding: '10px 0', userSelect: 'text', wordBreak: 'break-all' }}>SHA-256 {s.sha256}</div>
      <div style={{ display: 'flex', gap: 12 }}><button className="pill" disabled={busy} onClick={go}>{s.installedVersion ? 'Aktualisieren' : 'Installieren'}</button><button className="chip" onClick={onDone}>Abbrechen</button></div>
    </div>
  )
}

function Settings({ p, reload }: { p: PluginInfo; reload: () => void }) {
  if (!p.settings.length) return null
  const set = (key: string, v: unknown) => api.pluginSetting(p.id, key, v).then(reload).catch(e => toast(e.message))
  return <>{p.settings.map(s => (
    <div key={s.key} className="set-row"><div>{s.label}</div>
      {s.type === 'toggle' ? <button role="switch" aria-checked={!!p.values[s.key]} aria-label={s.label} className={'sw' + (p.values[s.key] ? ' on' : '')} onClick={() => set(s.key, !p.values[s.key])}><i /></button>
        : s.type === 'select' ? <select className="sel" aria-label={s.label} value={String(p.values[s.key] ?? '')} onChange={e => set(s.key, e.target.value)}>{(s.options || []).map(o => <option key={o}>{o}</option>)}</select>
        : <input className="sel" aria-label={s.label} type={s.type === 'password' ? 'password' : 'text'} defaultValue={String(p.values[s.key] ?? '')} style={{ width: 240, userSelect: 'text' }} onBlur={e => { if (e.target.value !== String(p.values[s.key] ?? '')) set(s.key, e.target.value) }} />}
    </div>))}</>
}

function Logs({ id }: { id: string }) {
  const [l, setL] = useState<{ t: number; level: string; text: string }[]>([])
  useEffect(() => { const f = () => api.pluginLogs(id).then(setL).catch(() => {}); f(); const t = setInterval(f, 2000); return () => clearInterval(t) }, [id])
  return <div style={{ maxHeight: 220, overflowY: 'auto', fontSize: 12, lineHeight: 1.6, padding: '8px 0', userSelect: 'text', fontFamily: 'ui-monospace, monospace' }}>
    {l.length === 0 && <div style={{ color: 'var(--dim)' }}>Keine Einträge</div>}
    {l.map((x, i) => <div key={i} style={{ color: x.level === 'error' ? '#ff7a72' : 'var(--sub)' }}>{new Date(x.t).toLocaleTimeString('de-DE')} {x.text}</div>)}
  </div>
}

function Installed({ list, reload }: { list: PluginInfo[]; reload: () => void }) {
  const [open, setOpen] = useState('')
  const [logs, setLogs] = useState('')
  if (!list.length) return <div className="empty">Keine Plugins installiert.</div>
  return <>{list.map(p => (
    <div key={p.id} style={{ borderBottom: '1px solid var(--line)', padding: '14px 0' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t1" style={{ fontWeight: 700 }}>{p.name} <span style={{ color: 'var(--sub)', fontWeight: 400 }}>{p.version}</span></div>
          <div style={{ color: 'var(--sub)', fontSize: 13 }}>{p.error ? p.error : [p.description, p.author].filter(Boolean).join(' · ')}</div>
        </div>
        {!p.error && p.needsApproval && <button className="chip on" onClick={() => api.pluginApprove(p.id).then(reload).catch(e => toast(e.message))}>Berechtigungen prüfen</button>}
        {!p.error && !p.needsApproval && <span style={{ color: p.running ? 'var(--accent)' : 'var(--dim)', fontSize: 13 }}>{p.theme && !p.running ? (p.enabled ? 'Theme aktiv' : 'aus') : p.running ? 'läuft' : p.enabled ? 'gestoppt' : 'aus'}</span>}
        {!p.error && <button role="switch" aria-checked={p.enabled} aria-label={`${p.name} aktivieren`} className={'sw' + (p.enabled ? ' on' : '')} onClick={() => api.pluginToggle(p.id, !p.enabled).then(reload).catch(e => toast(e.message))}><i /></button>}
        <button className="chip" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? '' : p.id)}>Details</button>
      </div>
      {open === p.id && <div style={{ padding: '10px 0 0 0', maxWidth: 760 }}>
        <Perms list={p.permissions} />
        {p.needsApproval && <div style={{ color: '#ff9a4d', padding: '8px 0' }}>Dieses Plugin verlangt Berechtigungen, die noch nicht freigegeben sind.</div>}
        <Settings p={p} reload={reload} />
        <div style={{ display: 'flex', gap: 12, padding: '12px 0 0' }}>
          <button className="chip" onClick={() => setLogs(logs === p.id ? '' : p.id)}>{logs === p.id ? 'Protokoll ausblenden' : 'Protokoll'}</button>
          {p.homepage && <span style={{ color: 'var(--sub)', alignSelf: 'center', userSelect: 'text' }}>{p.homepage}</span>}
          <span style={{ flex: 1 }} />
          <button className="chip" onClick={() => { if (window.confirm(`„${p.name}“ entfernen?`)) api.pluginRemove(p.id).then(reload).catch(e => toast(e.message)) }}>Entfernen</button>
        </div>
        {logs === p.id && <Logs id={p.id} />}
      </div>}
    </div>))}</>
}

function Market({ list, onStage }: { list: PluginInfo[]; onStage: (s: PluginStage) => void }) {
  const [d, setD] = useState<{ plugins: MarketEntry[]; errors: string[]; registries: string[] } | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => { api.pluginMarket().then(setD).catch(e => toast(e.message)) }, [list.length])
  if (!d) return <div className="empty">Lädt …</div>
  if (!d.registries.length) return <div className="empty">Keine Plugin-Quelle eingetragen. Unter „Quellen“ eine Adresse hinzufügen.</div>
  const shown = d.plugins.filter(p => (p.name + ' ' + p.description + ' ' + p.author).toLowerCase().includes(q.toLowerCase()))
  return <>
    {d.errors.map(e => <div key={e} role="alert" style={{ color: '#ff7a72', padding: '4px 0' }}>{e}</div>)}
    <input className="sel" aria-label="Plugins suchen" placeholder="Suchen" value={q} onChange={e => setQ(e.target.value)} style={{ width: 260, margin: '4px 0 12px', userSelect: 'text' }} />
    {shown.length === 0 && !d.errors.length && <div className="empty">Keine Plugins gefunden.</div>}
    {shown.map(p => (
      <div key={p.registry + p.id} style={{ display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid var(--line)', padding: '14px 0' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t1" style={{ fontWeight: 700 }}>{p.name} <span style={{ color: 'var(--sub)', fontWeight: 400 }}>{p.version}</span></div>
          <div style={{ color: 'var(--sub)', fontSize: 13 }}>{[p.description, p.author, p.registry].filter(Boolean).join(' · ')}</div>
        </div>
        <button className="chip on" disabled={p.installed === p.version} onClick={() => api.pluginStageUrl(p).then(onStage).catch(e => toast(e.message))}>{p.installed === p.version ? 'Installiert' : p.installed ? 'Aktualisieren' : 'Installieren'}</button>
      </div>))}
  </>
}

function Sources() {
  const [list, setList] = useState<string[]>([]); const [url, setUrl] = useState('')
  const load = () => api.pluginMarket().then(d => setList(d.registries)).catch(() => {})
  useEffect(() => { load() }, [])
  const add = () => api.pluginAddRegistry(url).then(() => { setUrl(''); load() }).catch(e => toast(e.message))
  return <div style={{ maxWidth: 760 }}>
    {list.map(u => <div key={u} className="set-row"><div style={{ userSelect: 'text', wordBreak: 'break-all' }}>{u}</div><button className="chip" onClick={() => api.pluginRemoveRegistry(u).then(load)}>Entfernen</button></div>)}
    <div style={{ display: 'flex', gap: 8, paddingTop: 16 }}>
      <input className="sel" aria-label="Adresse der Plugin-Quelle" placeholder="https://…/index.json" value={url} onChange={e => setUrl(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add() }} style={{ flex: 1, userSelect: 'text' }} />
      <button className="chip on" disabled={!url.trim()} onClick={add}>Hinzufügen</button>
    </div>
  </div>
}

export default function PluginsView() {
  const [tab, setTab] = useState<Tab>('Installiert')
  const [list, setList] = useState<PluginInfo[]>([])
  const [stage, setStage] = useState<PluginStage | null>(null)
  const reload = () => api.pluginList().then(setList).catch(() => {})
  useEffect(() => { reload(); return window.tw.on('plugins', reload) }, [])
  const pick = () => api.pluginPick().then(s => s && setStage(s)).catch(e => toast(e.message))
  return (
    <div className="main-in">
      <h1 style={{ fontSize: 30, fontWeight: 800, padding: '24px 0 8px', letterSpacing: '-.03em', display: 'flex', alignItems: 'center', gap: 16 }}>Plugins<button className="chip" style={{ fontSize: 13, fontWeight: 600 }} onClick={pick}>Aus Datei installieren</button></h1>
      {stage && <Review s={stage} onDone={() => { setStage(null); reload() }} />}
      <div className="chips" style={{ padding: '8px 0 12px' }} role="tablist">{(['Installiert', 'Marktplatz', 'Quellen'] as Tab[]).map(t => <button key={t} role="tab" aria-selected={tab === t} className={'chip' + (tab === t ? ' on' : '')} onClick={() => setTab(t)}>{t}</button>)}</div>
      <div style={{ maxWidth: 760 }}>
        {tab === 'Installiert' && <Installed list={list} reload={reload} />}
        {tab === 'Marktplatz' && <Market list={list} onStage={setStage} />}
        {tab === 'Quellen' && <Sources />}
      </div>
    </div>
  )
}

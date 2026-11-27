// Einstellungen als eigene Seite, in Bereiche gegliedert
import { useEffect, useState } from 'react'
import { api, type DiscordCfg } from '../lib/api'
import { toast, reloadLib } from '../lib/store'
import { useAutoUpdate } from './UpdateBanner'
import { usePlayer, setCrossfade, setAutoplay, setEq, setSleep, setSpeed, speed, EQ_FREQS, EQ_PRESETS } from '../lib/player'
import { useTheme, setTheme, ACCENTS, LOOKS } from '../lib/theme'

const SECTIONS = ['Aussehen', 'Wiedergabe', 'Equalizer', 'Downloads', 'Bibliothek', 'Discord', 'System', 'Tastenkürzel'] as const
type Sec = typeof SECTIONS[number]
const SPEEDS = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 2]

function Sw({ on, set, label }: { on: boolean; set: (b: boolean) => void; label: string }) {
  return <button role="switch" aria-checked={on} aria-label={label} className={'sw' + (on ? ' on' : '')} onClick={() => set(!on)}><i /></button>
}
const Row = ({ l, children }: { l: string; children?: React.ReactNode }) => <div className="set-row"><div>{l}</div>{children}</div>
const Val = ({ children }: { children?: React.ReactNode }) => <span style={{ color: 'var(--sub)', userSelect: 'text' }}>{children}</span>

function useKv<T>(k: string, d: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(d)
  useEffect(() => { api.kv<T>(k, d).then(setV).catch(() => {}) }, [k]) // eslint-disable-line react-hooks/exhaustive-deps
  return [v, (n: T) => { setV(n); api.setKv(k, n) }]
}

const DISCORD_STATUS: Record<string, string> = { aus: 'Aus', suche: 'Sucht Discord', verbunden: 'Verbunden', fehler: 'Fehler', 'id-fehlt': 'Application-ID fehlt' }
function DiscordPane() {
  const [d, setD] = useState<DiscordCfg | null>(null)
  const [id, setId] = useState('')
  const [custom, setCustom] = useState(false)
  const load = () => api.discordConfig().then(v => { setD(v); setId(x => x || v.appId); if (v.socket) setCustom(true) }).catch(() => {})
  useEffect(() => { load(); const t = setInterval(load, 2500); return () => clearInterval(t) }, [])
  if (!d) return null
  const save = (o: { enabled?: boolean; appId?: string; socket?: string }, msg = 'Gespeichert') => api.discordSet(o).then(v => { setD(v); toast(msg) }).catch(e => toast(e.message))
  const auto = !d.socket
  const mode = auto ? 'auto' : (d.found.some(f => f.path === d.socket) ? d.socket : 'eigen')
  const pick = () => api.pickSocket().then(p => { if (p) save({ socket: p }) })
  const status = d.connected ? `Verbunden mit ${d.target || 'Discord'}` : (DISCORD_STATUS[d.status] || d.status) + (d.error ? `: ${d.error}` : '')
  return <>
    <Row l="Aktuellen Titel in Discord zeigen"><Sw on={d.enabled} set={b => save(id !== d.appId ? { enabled: b, appId: id } : { enabled: b }, b ? 'Discord-Status an' : 'Discord-Status aus')} label="Discord-Status" /></Row>
    <Row l="Application-ID"><input className="sel" aria-label="Application-ID" inputMode="numeric" placeholder="17 bis 20 Ziffern" value={id} onChange={e => setId(e.target.value.replace(/\D/g, '').slice(0, 20))} onBlur={() => { if (id !== d.appId) save({ appId: id }) }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} style={{ width: 240, userSelect: 'text' }} /></Row>
    <Row l="Programm">
      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <select className="sel" aria-label="Discord-Programm" value={custom && mode === 'auto' ? 'eigen' : mode} onChange={e => { const v = e.target.value; if (v === 'auto') { setCustom(false); save({ socket: '' }) } else if (v === 'eigen') { setCustom(true) } else { setCustom(false); save({ socket: v }) } }}>
          <option value="auto">Automatisch{d.found.length ? `: ${d.found.map(f => f.name).filter((n, i, a) => a.indexOf(n) === i).join(', ')}` : ' (nichts gefunden)'}</option>
          {d.found.map(f => <option key={f.path} value={f.path}>{f.name}{d.found.filter(x => x.name === f.name).length > 1 ? ` (${f.path.split('/').pop()})` : ''}</option>)}
          <option value="eigen">Eigener Pfad …</option>
        </select>
        {(custom || mode === 'eigen') && <button className="chip" onClick={pick}>Wählen</button>}
      </span>
    </Row>
    {(custom || mode === 'eigen') && <Row l="Pfad"><Val>{d.socket || 'nicht gewählt'}</Val></Row>}
    <Row l="Status"><Val>{status}</Val></Row>
  </>
}

function SystemPane({ version, tray, setTray }: { version?: string; tray: boolean; setTray: (b: boolean) => void }) {
  const [upd, setUpd] = useState<{ state: string; latest: string; url: string; error: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [rep, setRep] = useState('')
  const [auto, setAuto] = useKv('updateCheck', true)
  const au = useAutoUpdate()
  const check = (force: boolean) => { setBusy(true); api.updateCheck(force).then(setUpd).catch(e => setUpd({ state: 'error', latest: '', url: '', error: e.message })).finally(() => setBusy(false)) }
  useEffect(() => { if (auto) check(false) }, [auto]) // eslint-disable-line react-hooks/exhaustive-deps
  const say = !upd ? '' : upd.state === 'new' ? `Version ${upd.latest} ist verfügbar` : upd.state === 'current' ? 'Aktuell' : upd.state === 'none' ? 'Keine Veröffentlichung gefunden' : upd.error
  const aSay = !au ? '' : au.state === 'checking' ? 'Prüfe …' : au.state === 'downloading' ? `Lade ${au.latest} (${au.percent} %)` : au.state === 'ready' ? `Version ${au.latest} ist heruntergeladen` : au.state === 'current' ? 'Aktuell' : au.state === 'offline' ? au.error : au.state === 'error' ? au.error : ''
  const make = () => api.diagnose().then(setRep).catch(e => toast(e.message))
  return <>
    <Row l="Beim Schließen in den Tray minimieren"><Sw on={tray} set={setTray} label="Tray" /></Row>
    <Row l="Version"><Val>{version}</Val></Row>
    <Row l="Automatisch nach Updates suchen"><Sw on={auto} set={setAuto} label="Automatisch nach Updates suchen" /></Row>
    <Row l="Updates"><span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
      <Val>{au && au.state !== 'disabled' ? aSay : busy ? 'Prüfe …' : say}</Val>
      {au?.state === 'ready' && <button className="chip on" style={{ borderRadius: 8 }} onClick={() => api.autoUpdateInstall().catch(e => toast(e.message))}>Jetzt neu starten und installieren</button>}
      {au && au.state === 'disabled' && upd?.state === 'new' && <button className="chip on" style={{ borderRadius: 8 }} onClick={() => api.openRelease(upd.url)}>Öffnen</button>}
      <button className="chip" style={{ borderRadius: 8 }} disabled={busy || au?.state === 'checking' || au?.state === 'downloading' || au?.state === 'ready'} onClick={() => { if (au && au.state !== 'disabled') { setBusy(true); api.autoUpdateCheck().catch(e => toast(e.message)).finally(() => setBusy(false)) } else check(true) }}>Jetzt nach Updates suchen</button>
    </span></Row>
    {au?.state === 'disabled' && <Row l=""><Val>{au.note}</Val></Row>}
    <Row l="Diagnose"><span style={{ display: 'flex', gap: 12 }}>
      <button className="chip" onClick={make}>Erstellen</button>
      {rep && <button className="chip on" onClick={() => api.diagnoseCopy(rep).then(() => toast('Diagnose kopiert'))}>Kopieren</button>}
    </span></Row>
    {rep && <pre aria-label="Diagnose" style={{ margin: '4px 0 0', padding: 12, maxHeight: 340, overflow: 'auto', fontSize: 12, lineHeight: 1.55, whiteSpace: 'pre-wrap', userSelect: 'text', background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 6 }}>{rep}</pre>}
  </>
}

export default function SettingsView({ go }: { go: (r: { k: 'setup'; only?: 'storage' }) => void }) {
  const [sec, setSec] = useState<Sec>('Aussehen')
  const p = usePlayer(); const th = useTheme()
  const [cfg, setCfg] = useState<{ jellyfin: boolean; musicDir: string; sync: boolean; syncBackend: string; syncTarget: string; version: string } | null>(null)
  const [prof, setProf] = useState<{ user: string; server: string } | null>(null)
  const [sleep, setSl] = useState(0)
  const [tray, setTray] = useKv('trayClose', true)
  const [par, setPar] = useKv('dlParallel', 2)
  const [fsViz, setFsViz] = useKv('fsViz', false)
  const [slim, setSlim] = useKv('slim', false)
  useEffect(() => { api.cfg().then(setCfg).catch(() => {}); api.profile().then(setProf).catch(() => {}) }, [])
  const left = p.sleepAt ? Math.max(0, Math.round((p.sleepAt - Date.now()) / 60000)) : 0

  return (
    <div className="main-in">
      <h1 style={{ fontSize: 30, fontWeight: 800, padding: '24px 0 8px', letterSpacing: '-.03em' }}>Einstellungen</h1>
      <div className="chips" style={{ padding: '8px 0 16px' }} role="tablist" aria-label="Bereiche">
        {SECTIONS.map(s => <button key={s} role="tab" aria-selected={sec === s} className={'chip' + (sec === s ? ' on' : '')} onClick={() => setSec(s)}>{s}</button>)}
      </div>
      <div style={{ maxWidth: 760 }}>
        {sec === 'Aussehen' && <>
          <div className="looks" role="radiogroup" aria-label="Look">{LOOKS.map(([k, l]) => <button key={k} role="radio" aria-checked={th.look === k} className={'look' + (th.look === k ? ' on' : '')} onClick={() => setTheme({ look: k })}><i style={{ background: k === 'hell' ? '#f7f8fb' : k === 'oled' ? '#000' : k === 'graphit' ? '#1d1e22' : '#0e1016' }} />{l}</button>)}</div>
          <Row l="Akzentfarbe aus dem Cover"><Sw on={th.dynamic} set={b => setTheme({ dynamic: b })} label="Dynamischer Akzent" /></Row>
          {!th.dynamic && <Row l="Feste Akzentfarbe"><div className="swatches">{ACCENTS.map(([n, c]) => <button key={c} className={'swatch' + (th.accent === c ? ' on' : '')} style={{ background: c }} aria-label={n} title={n} onClick={() => setTheme({ accent: c })} />)}</div></Row>}
          <Row l="Kompakte Listen"><Sw on={th.density === 'kompakt'} set={b => setTheme({ density: b ? 'kompakt' : 'luftig' })} label="Kompakte Listen" /></Row>
          <Row l="Seitenleiste eingeklappt"><Sw on={slim} set={b => { setSlim(b); toast('Gilt ab dem nächsten Start oder mit Strg+B') }} label="Seitenleiste eingeklappt" /></Row>
          <Row l="Visualizer im Vollbild"><Sw on={fsViz} set={setFsViz} label="Visualizer" /></Row>
        </>}

        {sec === 'Wiedergabe' && <>
          <Row l="Ähnliche Titel nach dem Ende der Warteschlange"><Sw on={p.autoplay} set={setAutoplay} label="Autoplay" /></Row>
          <Row l={`Überblenden: ${p.crossfade} s`}><input type="range" className="sl" style={{ ['--p' as string]: `${p.crossfade / 12 * 100}%`, flex: 'none', width: 180 }} min={0} max={12} step={1} value={p.crossfade} aria-label="Überblenden in Sekunden" onChange={e => setCrossfade(+e.target.value)} /></Row>
          <Row l="Wiedergabetempo"><select className="sel" aria-label="Tempo" value={p.speedTick === 1 ? speed : p.speedTick} onChange={e => setSpeed(+e.target.value)}>{SPEEDS.map(s => <option key={s} value={s}>{s === 1 ? 'Normal' : `${s}×`}</option>)}</select></Row>
          <Row l={`Einschlaf-Timer${left ? `: noch ca. ${left} Min.` : ''}`}><span style={{ display: 'flex', gap: 8 }}>
            <select className="sel" aria-label="Minuten" value={sleep} onChange={e => setSl(+e.target.value)}><option value={0}>Aus</option>{[5, 15, 30, 45, 60, 90].map(m => <option key={m} value={m}>{m} Min.</option>)}</select>
            <button className="chip on" onClick={() => { setSleep(sleep); toast(sleep ? `Timer: ${sleep} Min.` : 'Timer aus') }}>Setzen</button></span></Row>
        </>}

        {sec === 'Equalizer' && <>
          <Row l="Equalizer"><Sw on={p.eqOn} set={b => setEq(p.eq, b)} label="Equalizer" /></Row>
          <div className="chips" style={{ padding: '12px 0 0' }}>{Object.keys(EQ_PRESETS).map(n => <button key={n} className="chip" onClick={() => setEq(EQ_PRESETS[n], true)}>{n}</button>)}</div>
          <div className="eqs">{EQ_FREQS.map((f, i) => <div key={f}><input type="range" min={-12} max={12} step={1} value={p.eq[i]} aria-label={`${f} Hz`} onChange={e => { const n = p.eq.slice(); n[i] = +e.target.value; setEq(n, true) }} />{f >= 1000 ? f / 1000 + 'k' : f}</div>)}</div>
        </>}

        {sec === 'Downloads' && <>
          <Row l="Gleichzeitige Downloads"><select className="sel" aria-label="Parallele Downloads" value={par} onChange={e => setPar(+e.target.value)}>{[1, 2, 3, 4].map(n => <option key={n} value={n}>{n}</option>)}</select></Row>
          <Row l="Speicherziel"><span style={{ display: 'flex', gap: 12, alignItems: 'center' }}><Val>{cfg ? (!cfg.sync ? 'nicht eingerichtet' : cfg.syncBackend === 'local' ? `Lokal: ${cfg.musicDir}` : cfg.syncBackend === 'ssh' ? `SSH: ${cfg.syncTarget}` : cfg.syncBackend === 'dir' ? `Ordner: ${cfg.syncTarget}` : cfg.syncBackend) : ''}</Val><button className="chip" onClick={() => go({ k: 'setup', only: 'storage' })}>Ändern</button></span></Row>
        </>}

        {sec === 'Bibliothek' && <>
          <Row l="Jellyfin"><Val>{cfg ? (cfg.jellyfin ? 'verbunden' : 'nicht konfiguriert') : ''}</Val></Row>
          <Row l="Server"><Val>{prof?.server}</Val></Row>
          <Row l="Benutzer"><Val>{prof?.user}</Val></Row>
          <Row l="Server ändern"><button className="chip" onClick={() => go({ k: 'setup' })}>Einrichtung öffnen</button></Row>
          <Row l="Bibliothek neu laden"><button className="chip" onClick={() => { toast('Bibliothek wird neu geladen …'); api.refresh().then(() => reloadLib()).then(() => toast('Bibliothek neu geladen')).catch(e => toast(e.message)) }}>Neu laden</button></Row>
        </>}

        {sec === 'Discord' && <DiscordPane />}

        {sec === 'System' && <SystemPane version={cfg?.version} tray={tray} setTray={setTray} />}

        {sec === 'Tastenkürzel' && <div className="kb" style={{ paddingTop: 8 }}>
          <span>Kommandopalette</span><b><kbd className="k">Strg</kbd><kbd className="k">K</kbd></b>
          <span>Wiedergabe / Pause</span><b><kbd className="k">Leertaste</kbd></b>
          <span>Nächster / Vorheriger Titel</span><b><kbd className="k">Strg</kbd><kbd className="k">→</kbd><kbd className="k">←</kbd></b>
          <span>Lautstärke</span><b><kbd className="k">Strg</kbd><kbd className="k">↑</kbd><kbd className="k">↓</kbd></b>
          <span>Songtext</span><b><kbd className="k">Strg</kbd><kbd className="k">L</kbd></b>
          <span>Suche</span><b><kbd className="k">Strg</kbd><kbd className="k">F</kbd></b>
          <span>Seitenleiste ein-/ausklappen</span><b><kbd className="k">Strg</kbd><kbd className="k">B</kbd></b>
          <span>Vollbild</span><b><kbd className="k">F</kbd></b>
        </div>}
      </div>
    </div>
  )
}

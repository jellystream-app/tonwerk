// Spotify-Import: Dateien wählen -> Vorschau (was ist schon da, was fehlt) -> Import starten -> Fortschritt live
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { toast } from '../lib/store'
import type { SpImport } from '../lib/types'

export default function ImportView({ openPlaylist }: { openPlaylist: () => void }) {
  const [s, setS] = useState<SpImport | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [dlOn, setDlOn] = useState(false)
  useEffect(() => { api.spState().then(setS).catch(() => setS(null)); return window.tw.on('spimport', (v: SpImport | null) => setS(v)) }, [])

  const pick = async () => {
    setBusy(true)
    try {
      const files = await api.spPick(); if (!files.length) return
      setS(await api.spAnalyze(files, { download: dlOn }))
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  const start = async () => { setBusy(true); try { setS(await api.spStart({ download: dlOn })) } catch (e) { toast((e as Error).message) } finally { setBusy(false) } }
  const clear = async () => { await api.spClear(); setS(null) }

  const pct = s && s.total ? Math.round(((s.total - s.new - s.none) / Math.max(1, s.total)) * 100) : 0
  return (
    <div className="main-in">
      <h1 style={{ fontSize: 30, fontWeight: 800, padding: '24px 0 4px', letterSpacing: '-.03em' }}>Von Spotify importieren</h1>

      {s === undefined && <div className="empty">Lädt …</div>}

      {s === null && <>
        <div className="set-row" style={{ maxWidth: 680 }}><div>Fehlende Titel zusätzlich herunterladen</div>
          <button role="switch" aria-checked={dlOn} aria-label="Fehlende Titel herunterladen" className={'sw' + (dlOn ? ' on' : '')} onClick={() => setDlOn(v => !v)}><i /></button></div>
        <button className="pill" style={{ height: 44, padding: '0 24px', marginTop: 20, fontSize: 15 }} disabled={busy} onClick={pick}>{busy ? 'Liest …' : 'Dateien auswählen …'}</button>
      </>}

      {s && <>
        <div className="stats">
          <span><b>{s.total}</b>Titel</span><span><b>{s.lib + s.done}</b>aus Jellyfin</span><span><b>{s.yt + s.queued}</b>von YouTube</span>{s.phase === 'vorschau' && <span><b>{s.new}</b>zu suchen</span>}<span><b>{s.none}</b>nicht gefunden</span>
        </div>
        <progress value={pct} max={100} style={{ width: '100%', maxWidth: 760, accentColor: 'var(--accent)' }} />
        <div style={{ marginTop: 8, fontSize: 13, color: 'var(--sub)' }}>{s.busy ? s.msg || 'Arbeite …' : s.phase}{s.phase === 'Fehler' && s.msg ? ': ' + s.msg : ''}</div>

        <h2 className="sec">Lieblingssongs</h2>
        <div className="dl-row"><div className="t"><div className="t1">Favoriten</div><div className="t2" style={{ color: 'var(--sub)', fontSize: 13 }}>{s.favs.total ? `${s.favs.done} von ${s.favs.total} als Favorit gesetzt` : 'keine Datei gewählt'}</div></div></div>

        <h2 className="sec">Playlists </h2>
        {s.playlists.map(p => <div key={p.name} className="dl-row"><div className="t"><div className="t1">{p.name}</div>
          <div className="t2" style={{ color: 'var(--sub)', fontSize: 13 }}>{p.inPl} von {p.total} in der Playlist{p.yt ? ` · ${p.yt} von YouTube` : ''}{p.missing ? ` · ${p.missing} werden noch geladen` : ''}{p.none ? ` · ${p.none} nicht gefunden` : ''}</div></div>
</div>)}

        {s.unmatched.length > 0 && <details style={{ marginTop: 16, color: 'var(--sub)' }}><summary style={{ cursor: 'pointer' }}>{s.none} Titel nicht gefunden</summary>
          <div style={{ padding: '8px 0', lineHeight: 1.7, fontSize: 13, userSelect: 'text' }}>{s.unmatched.map((x, i) => <div key={i}>{x}</div>)}</div></details>}

        <div style={{ display: 'flex', gap: 12, margin: '28px 0', alignItems: 'center', flexWrap: 'wrap' }}>
          {s.phase === 'vorschau' && <>
            <button className="pill" style={{ height: 44, padding: '0 24px', fontSize: 15 }} disabled={busy || s.busy} onClick={start}>{busy || s.busy ? 'Läuft …' : s.new ? `Import starten (${s.new} Titel suchen)` : 'Import starten'}</button>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--sub)', fontSize: 13 }}><input type="checkbox" checked={dlOn} onChange={e => setDlOn(e.target.checked)} />Fehlende Titel zusätzlich herunterladen</label>
          </>}
          {s.phase === 'wartet auf Downloads' && <button className="chip on" disabled={s.busy} onClick={() => api.spFinalize().then(setS)}>Jetzt prüfen</button>}
          {s.playlists.some(p => p.plId) && <button className="chip" onClick={openPlaylist}>Zur Bibliothek</button>}
          <button className="chip" disabled={s.busy} onClick={clear}>{s.phase === 'fertig' || s.phase === 'vorschau' ? 'Schließen' : 'Abbrechen und verwerfen'}</button>
        </div>
      </>}
    </div>
  )
}

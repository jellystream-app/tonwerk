// Smart-Playlists: Vorlagen und eigene Regeln mit Live-Vorschau. Regeln werden bei jedem Öffnen frisch ausgewertet.
import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { toast, reloadLib } from '../lib/store'
import type { SmartRule, SmartCond } from '../lib/types'

type FieldDef = { l: string; ops: [string, string][]; kind: 'bool' | 'num' | 'text'; unit?: string }
const NUM: [string, string][] = [['gt', 'mehr als'], ['lt', 'weniger als'], ['eq', 'genau']]
const TXT: [string, string][] = [['has', 'enthält'], ['not', 'enthält nicht']]
const FIELDS: Record<string, FieldDef> = {
  fav: { l: 'Favorit', ops: [['is', 'ist']], kind: 'bool' },
  plays: { l: 'Wiedergaben', ops: NUM, kind: 'num' },
  skips: { l: 'Skips', ops: NUM, kind: 'num' },
  daysSincePlayed: { l: 'Zuletzt gehört vor', ops: NUM, kind: 'num', unit: 'Tagen' },
  daysSinceAdded: { l: 'Hinzugefügt vor', ops: NUM, kind: 'num', unit: 'Tagen' },
  genre: { l: 'Genre', ops: TXT, kind: 'text' },
  artist: { l: 'Künstler', ops: TXT, kind: 'text' },
  album: { l: 'Album', ops: TXT, kind: 'text' },
  year: { l: 'Jahr', ops: NUM, kind: 'num' },
  duration: { l: 'Dauer', ops: NUM, kind: 'num', unit: 'Sekunden' },
}
const blank = (): SmartRule => ({ id: '', title: 'Neue Smart-Playlist', all: true, conds: [{ f: 'fav', op: 'is', v: true }], sort: 'zufall', limit: 50 })

export default function SmartView({ openPlaylist, edit }: { openPlaylist: (id: string, title: string) => void; edit?: string }) {
  const [d, setD] = useState<{ rules: SmartRule[]; presets: (SmartRule & { desc: string })[] } | null>(null)
  const [r, setR] = useState<SmartRule | null>(null)
  const [pv, setPv] = useState<{ count: number; sample: string[] } | null>(null)
  const load = () => api.smartList().then(setD).catch(() => {})
  const opened = useRef(false)
  useEffect(() => { load() }, [])
  useEffect(() => { if (edit && d && !opened.current) { opened.current = true; const x = d.rules.find(q => q.id === edit); if (x) setR(x) } }, [edit, d])
  useEffect(() => { if (!r) { setPv(null); return } const t = setTimeout(() => api.smartPreview(r).then(setPv).catch(() => setPv(null)), 250); return () => clearTimeout(t) }, [r])

  const save = async () => { if (!r) return; const s = await api.smartSave({ ...r, title: r.title.trim() || 'Smart-Playlist' }); setR(null); await load(); await reloadLib(); toast(`„${s.title}“ gespeichert`) }
  const del = async (x: SmartRule) => { await api.plDelete(x.id); await load(); await reloadLib(); toast(`„${x.title}“ gelöscht`) }
  const setC = (i: number, p: Partial<SmartCond>) => setR(v => v && { ...v, conds: v.conds.map((c, k) => (k === i ? { ...c, ...p } : c)) })
  const setField = (i: number, f: string) => setC(i, { f, op: FIELDS[f].ops[0][0], v: FIELDS[f].kind === 'bool' ? true : FIELDS[f].kind === 'num' ? 30 : '' })

  return (
    <div className="main-in">
      <h1 style={{ fontSize: 30, fontWeight: 800, padding: '24px 0 4px', letterSpacing: '-.03em' }}>Smart-Playlists</h1>

      {!r && d && <>
        {d.rules.length > 0 && <><h2 className="sec">Deine Smart-Playlists</h2>
          {d.rules.map(x => <div key={x.id} className="dl-row"><div className="t"><div className="t1">{x.title}</div><div className="t2" style={{ color: 'var(--sub)', fontSize: 13 }}>{x.conds.length} {x.conds.length === 1 ? 'Regel' : 'Regeln'}{x.limit ? ` · max. ${x.limit} Titel` : ''}</div></div>
            <button className="chip on" onClick={() => openPlaylist(x.id, x.title)}>Öffnen</button><button className="chip" onClick={() => setR(x)}>Bearbeiten</button><button className="chip" onClick={() => del(x)}>Löschen</button></div>)}</>}
        <h2 className="sec">Vorlagen</h2>
        <div className="shelf wrap">{d.presets.map(p => <button key={p.title} className="card" style={{ textAlign: 'left', minHeight: 120 }} onClick={() => setR({ ...p, id: '' })}><div className="t1">{p.title}</div></button>)}</div>
        <button className="pill" style={{ height: 44, padding: '0 24px', marginTop: 24, fontSize: 15 }} onClick={() => setR(blank())}>Eigene Regel erstellen</button>
      </>}

      {r && <div style={{ maxWidth: 760, marginTop: 20 }}>
        <input className="sel" aria-label="Name" value={r.title} onChange={e => setR({ ...r, title: e.target.value })} style={{ width: '100%', fontSize: 20, fontWeight: 700, padding: '10px 12px', userSelect: 'text' }} />
        <div className="set-row"><div>Titel müssen</div><select className="sel" aria-label="Verknüpfung" value={r.all === false ? 'any' : 'all'} onChange={e => setR({ ...r, all: e.target.value === 'all' })}><option value="all">alle Regeln erfüllen</option><option value="any">mindestens eine Regel erfüllen</option></select></div>
        {r.conds.map((c, i) => { const F = FIELDS[c.f]; return (
          <div key={i} className="set-row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'flex-start' }}>
            <select className="sel" aria-label="Feld" value={c.f} onChange={e => setField(i, e.target.value)}>{Object.entries(FIELDS).map(([k, f]) => <option key={k} value={k}>{f.l}</option>)}</select>
            <select className="sel" aria-label="Vergleich" value={c.op} onChange={e => setC(i, { op: e.target.value })}>{F.ops.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            {F.kind === 'bool' ? <select className="sel" aria-label="Wert" value={c.v ? '1' : '0'} onChange={e => setC(i, { v: e.target.value === '1' })}><option value="1">ja</option><option value="0">nein</option></select>
              : <input className="sel" aria-label="Wert" type={F.kind === 'num' ? 'number' : 'text'} value={String(c.v)} onChange={e => setC(i, { v: F.kind === 'num' ? Number(e.target.value) : e.target.value })} style={{ width: 130, userSelect: 'text' }} />}
            {F.unit && <span style={{ color: 'var(--sub)' }}>{F.unit}</span>}
            <span style={{ flex: 1 }} /><button className="ghost" aria-label="Regel entfernen" onClick={() => setR({ ...r, conds: r.conds.filter((_, k) => k !== i) })}>✕</button>
          </div>) })}
        <button className="chip" style={{ margin: '12px 0' }} onClick={() => setR({ ...r, conds: [...r.conds, { f: 'plays', op: 'gt', v: 0 }] })}>+ Regel</button>
        <div className="set-row"><div>Sortierung</div><select className="sel" aria-label="Sortierung" value={r.sort} onChange={e => setR({ ...r, sort: e.target.value })}><option value="zufall">Zufällig (stabil pro Tag)</option><option value="neu">Neueste zuerst</option><option value="plays">Meistgespielt</option><option value="jahr">Jahr</option><option value="az">A–Z</option></select></div>
        <div className="set-row"><div>Maximal</div><input className="sel" aria-label="Maximale Anzahl" type="number" min={0} value={r.limit} onChange={e => setR({ ...r, limit: Math.max(0, Number(e.target.value)) })} style={{ width: 90 }} /></div>
        <div style={{ margin: '16px 0', color: 'var(--sub)' }}>{pv ? `${pv.count} Titel` : '…'}</div>
        <div style={{ display: 'flex', gap: 12 }}><button className="pill" style={{ height: 44, padding: '0 24px' }} onClick={save} disabled={!r.conds.length}>Speichern</button><button className="chip" onClick={() => setR(null)}>Abbrechen</button></div>
      </div>}
    </div>
  )
}

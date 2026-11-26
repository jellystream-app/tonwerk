// Playlist bearbeiten: Umbenennen, Cover, Regeln (Smart), Löschen
import { useEffect, useState } from 'react'
import type { Playlist } from '../lib/types'
import { api } from '../lib/api'
import { toast, reloadLib } from '../lib/store'
import { More } from './Icons'
import type { Go } from './Views'

export type PlDlg = null | 'rename' | 'delete'
export default function PlaylistActions({ p, go, reload, openDelete }: { p: Playlist; go: Go; reload: () => void; openDelete?: boolean }) {
  const [menu, setMenu] = useState(false)
  const [dlg, setDlg] = useState<PlDlg>(openDelete ? 'delete' : null)
  const [name, setName] = useState(p.title)
  useEffect(() => { if (!menu) return; const c = () => setMenu(false); window.addEventListener('click', c); return () => window.removeEventListener('click', c) }, [menu])
  const fail = (e: unknown) => toast((e as Error).message)

  const rename = async () => { const n = name.trim(); if (!n || n === p.title) return setDlg(null); try { await api.plRename(p.id, n); await reloadLib(); reload(); setDlg(null) } catch (e) { fail(e) } }
  const del = async () => { try { await api.plDelete(p.id); await reloadLib(); setDlg(null); go({ k: 'library' }); toast(`„${p.title}“ gelöscht`) } catch (e) { fail(e) } }
  const pick = async () => { try { if (await api.plCoverPick(p.id)) { await reloadLib(); reload() } } catch (e) { fail(e) } }
  const reset = async () => { try { await api.plCoverReset(p.id); await reloadLib(); reload() } catch (e) { fail(e) } }

  return (
    <div style={{ position: 'relative' }} onClick={e => e.stopPropagation()}>
      <button className="ghost big" aria-label="Playlist bearbeiten" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(v => !v)}><More s={32} /></button>
      {menu && <div className="ctx" role="menu" style={{ position: 'absolute', left: 0, top: '100%', minWidth: 220 }}>
        <button role="menuitem" onClick={() => { setMenu(false); setName(p.title); setDlg('rename') }}>Umbenennen</button>
        {p.smart && <button role="menuitem" onClick={() => { setMenu(false); go({ k: 'smart', edit: p.id }) }}>Regeln bearbeiten</button>}
        <button role="menuitem" onClick={() => { setMenu(false); pick() }}>Cover ändern</button>
        <button role="menuitem" onClick={() => { setMenu(false); reset() }}>Cover zurücksetzen</button>
        <hr />
        <button role="menuitem" onClick={() => { setMenu(false); setDlg('delete') }}>Löschen</button>
      </div>}
      {dlg && <div className="modal-bg" onClick={() => setDlg(null)}>
        <div className="modal" role="dialog" aria-modal="true" aria-label={dlg === 'rename' ? 'Umbenennen' : 'Löschen'} style={{ width: 'min(440px, 92vw)' }} onClick={e => e.stopPropagation()}>
          {dlg === 'rename' ? <>
            <h3>Playlist umbenennen</h3>
            <input className="sel" autoFocus aria-label="Name" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') rename(); if (e.key === 'Escape') setDlg(null) }} style={{ width: '100%', fontSize: 16, padding: '10px 12px', userSelect: 'text' }} />
            <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end', paddingTop: 20 }}><button className="chip" onClick={() => setDlg(null)}>Abbrechen</button><button className="pill" onClick={rename}>Speichern</button></div>
          </> : <>
            <h3>„{p.title}“ löschen?</h3>
            <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end', paddingTop: 12 }}><button className="chip" onClick={() => setDlg(null)}>Abbrechen</button><button className="pill" onClick={del}>Löschen</button></div>
          </>}
        </div>
      </div>}
    </div>
  )
}

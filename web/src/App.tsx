import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { Library } from './lib/types'
import { api, fmt } from './lib/api'
import { usePlayer, useTime, current, toggle, next, previous, seek, setVolume, toggleMute, toggleShuffle, cycleRepeat, toggleFav, restore } from './lib/player'
import { bindToast, bindLib, initDl, useDl } from './lib/store'
import { loadTheme, setDynamicFrom } from './lib/theme'
import { coverUrl } from './lib/api'
import UpdateBanner from './ui/UpdateBanner'
import { Cov, CtxMenu, ArtistName, setNavigator, multiMode } from './ui/bits'
import { Play, Pause, Next, Prev, Shuffle, Repeat, Home as HomeI, Search as SearchI, Library as LibI, Heart, Down, Queue, Mic, Vol, Mute, Gear, X, Back, Fwd, Panel } from './ui/Icons'
import {
  HomeView, SearchView, LibraryView, LikedView, AlbumView, ArtistView, PlaylistView, MixView, YtAlbumView, DownloadsView,
  RightPanel, libItems, type Route, type Go,
} from './ui/Views'

const FullscreenPlayer = lazy(() => import('./ui/FullscreenPlayer'))
const PluginPage = lazy(() => import('./ui/PluginPage'))
const PluginsView = lazy(() => import('./ui/PluginsView'))
const SetupView = lazy(() => import('./ui/SetupView'))
const SettingsView = lazy(() => import('./ui/SettingsView'))
const ImportView = lazy(() => import('./ui/ImportView'))
const SmartView = lazy(() => import('./ui/SmartView'))
const Palette = lazy(() => import('./ui/Palette'))
type Nav = { hist: Route[]; pos: number }
type PanelTab = null | 'np' | 'queue' | 'lyrics'

function ProgressBar() {
  const { pos, dur } = useTime()
  const pct = dur ? Math.min(100, (pos / dur) * 100) : 0
  return (
    <div className="bar">
      <span>{fmt(pos)}</span>
      <input type="range" className="sl" min={0} max={Math.max(1, Math.floor(dur))} step={1} value={Math.floor(pos)} style={{ ['--p' as string]: pct + '%' }} aria-label="Position" aria-valuetext={`${fmt(pos)} von ${fmt(dur)}`} onChange={e => seek(+e.target.value)} />
      <span>{fmt(dur)}</span>
    </div>
  )
}

export default function App() {
  const [nav, setNav] = useState<Nav>({ hist: [{ k: 'home' }], pos: 0 })
  const route = nav.hist[nav.pos]
  const [lib, setLib] = useState<Library | null>(null)
  const [q, setQ] = useState('')
  const [toastMsg, setToastMsg] = useState('')
  const [panel, setPanel] = useState<PanelTab>(null)
  const [prof, setProf] = useState<{ user: string; server: string; jellyfin: boolean } | null>(null)
  useEffect(() => { if (!prof) return; const c = () => setProf(null); const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setProf(null) }; window.addEventListener('click', c); window.addEventListener('keydown', k); return () => { window.removeEventListener('click', c); window.removeEventListener('keydown', k) } }, [prof])
  const [fs, setFs] = useState(false)
  const [pal, setPal] = useState(false)
  const [plugPages, setPlugPages] = useState<{ pid: string; pname: string; id: string; title: string }[]>([])
  const [slim, setSlim] = useState(false)
  const [side, setSide] = useState<'alle' | 'alben' | 'künstler' | 'playlists'>('alle')
  const main = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const p = usePlayer(); const t = current(); const dl = useDl()

  const top = () => { multiMode(false); main.current?.scrollTo({ top: 0 }) }
  const go: Go = r => {
    setNav(n => {
      const cur = n.hist[n.pos]
      if (JSON.stringify(cur) === JSON.stringify(r)) return n
      const hist = [...n.hist.slice(0, n.pos + 1), r]
      return { hist, pos: hist.length - 1 }
    })
    top()
  }
  setNavigator(go)
  const back = () => { setNav(n => ({ ...n, pos: Math.max(0, n.pos - 1) })); top() }
  const fwd = () => { setNav(n => ({ ...n, pos: Math.min(n.hist.length - 1, n.pos + 1) })); top() }

  useEffect(() => {
    let tm: ReturnType<typeof setTimeout>
    bindLib(setLib)
    bindToast(m => { setToastMsg(m); clearTimeout(tm); tm = setTimeout(() => setToastMsg(''), 3200) })
    initDl().catch(() => {}); restore().catch(() => {}); loadTheme().catch(() => {})
    api.kv('slim', false).then(v => setSlim(v === true)).catch(() => {})
    api.cfg().then(async c => { if (!c.jellyfin && (await api.kv('setupSkipped', false)) !== true) go({ k: 'setup' }) }).catch(() => {})
    const applyThemes = () => api.pluginThemes().then(css => { let el = document.getElementById('tw-plugin-themes'); if (!el) { el = document.createElement('style'); el.id = 'tw-plugin-themes'; document.head.appendChild(el) } el.textContent = css }).catch(() => {})
    const loadPages = () => api.pluginList().then(l => setPlugPages(l.filter(p => p.enabled && !p.needsApproval && !p.error).flatMap(p => p.pages.map(g => ({ pid: p.id, pname: p.name, id: g.id, title: g.title }))))).catch(() => {})
    // Update-Hinweis: einmal pro Start, nur wenn eingeschaltet, nur wenn eine neuere Version da ist, und jede Version nur einmal melden
    const upd = setTimeout(() => api.kv('updateCheck', true).then(async on => {
      if (on === false) return
      const r = await api.updateCheck(false); if (r.state !== 'new') return
      if ((await api.kv('updateSeen', '')) === r.latest) return
      api.setKv('updateSeen', r.latest); setToastMsg(`Tonwerk ${r.latest} ist verfügbar (Einstellungen → System)`)
    }).catch(() => {}), 8000)
    applyThemes(); loadPages(); const offPl = window.tw.on('plugins', () => { applyThemes(); loadPages() })
    api.library().then(setLib).catch(e => setToastMsg('Bibliothek: ' + e.message))
    return () => { clearTimeout(tm); clearTimeout(upd); offPl() }
  }, [])
  useEffect(() => { setDynamicFrom(t ? coverUrl(t, 64) : '') }, [t?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.playing(t).catch(() => {}) }, [t?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      const typing = (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range') || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
      const k = e.key.toLowerCase()
      if (k === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing && current()) { e.preventDefault(); setFs(true) }
      else if (e.ctrlKey && k === 'k') { e.preventDefault(); setPal(v => !v) }
      else if (e.ctrlKey && k === 'b') { e.preventDefault(); setSlim(v => { api.setKv('slim', !v); return !v }) }
      else if (e.ctrlKey && k === 'l') { e.preventDefault(); setPanel(v => (v === 'lyrics' ? null : 'lyrics')) }
      else if (e.ctrlKey && k === 'f') { e.preventDefault(); search.current?.focus() }
      else if (e.ctrlKey && e.key === 'ArrowRight') { e.preventDefault(); next() }
      else if (e.ctrlKey && e.key === 'ArrowLeft') { e.preventDefault(); previous() }
      else if (e.ctrlKey && e.key === 'ArrowUp') { e.preventDefault(); setVolume(p.volume + 0.05) }
      else if (e.ctrlKey && e.key === 'ArrowDown') { e.preventDefault(); setVolume(p.volume - 0.05) }
      else if (e.key === ' ' && !typing && el.tagName !== 'BUTTON') { e.preventDefault(); toggle() }
      else if (e.key === 'Escape') { setPal(false); (document.activeElement as HTMLElement)?.blur() }
    }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [p.volume])

  const onSearch = (v: string) => {
    setQ(v)
    if (!v.trim()) return
    if (route.k === 'search') setNav(n => ({ ...n, hist: n.hist.map((r, i) => (i === n.pos ? { k: 'search', q: v } : r)) }))
    else go({ k: 'search', q: v })
  }
  const fav = t ? p.favs.includes(t.id) || t.fav : false
  const active = Object.values(dl).filter(s => s.status === 'läuft' || s.status === 'wartet').length
  const sideItems = lib ? libItems(lib, side, 'neu', '').slice(0, 60) : []
  const k = route.k

  let view = null
  switch (route.k) {
    case 'home': view = <HomeView go={go} lib={lib} />; break
    case 'search': view = <SearchView onPick={onSearch} q={route.q} go={go} scroller={main} lib={lib} />; break
    case 'library': view = <LibraryView lib={lib} go={go} />; break
    case 'liked': view = <LikedView lib={lib} scroller={main} />; break
    case 'downloads': view = <DownloadsView />; break
    case 'smart': view = <Suspense fallback={null}><SmartView key={route.edit || ''} edit={route.edit} openPlaylist={(id, title) => go({ k: 'playlist', p: { id, rawId: id, title, count: 0, cover: '', smart: true } })} /></Suspense>; break
    case 'plugin': view = <Suspense fallback={null}><PluginPage key={route.id + ':' + route.page} pluginId={route.id} pageId={route.page} /></Suspense>; break
    case 'plugins': view = <Suspense fallback={null}><PluginsView /></Suspense>; break
    case 'setup': view = <Suspense fallback={null}><SetupView only={route.only} done={() => { api.library().then(setLib).catch(() => {}); go(route.only ? { k: 'settings' } : { k: 'home' }) }} /></Suspense>; break
    case 'settings': view = <Suspense fallback={null}><SettingsView go={go} /></Suspense>; break
    case 'import': view = <Suspense fallback={null}><ImportView openPlaylist={() => go({ k: 'library' })} /></Suspense>; break
    case 'album': view = <AlbumView a={route.a} scroller={main} go={go} />; break
    case 'artist': view = <ArtistView a={route.a} scroller={main} go={go} />; break
    case 'playlist': view = <PlaylistView key={route.p.id + (route.del ? 'd' : '')} p={route.p} del={route.del} lib={lib} scroller={main} go={go} />; break
    case 'mix': view = <MixView m={route.m} scroller={main} />; break
    case 'ytalbum': view = <YtAlbumView r={route} scroller={main} />; break
  }

  return (
    <div className={'app' + (panel ? ' right' : '') + (slim ? ' slim' : '')}>
      <header className="top">
        <div className="brand"><img src="./icon.png" alt="" />Tonwerk</div>
        <div className="top-mid">
          <button className="round" aria-label="Startseite" onClick={() => go({ k: 'home' })}><HomeI /></button>
          <div className="search" role="search">
            <SearchI s={22} />
            <input ref={search} aria-label="Suche" placeholder="Was möchtest du hören?" value={q} onChange={e => onSearch(e.target.value)} />
            {q && <button aria-label="Suche leeren" onClick={() => setQ('')}><X s={20} /></button>}
          </div>
        </div>
        <div className="top-r">
          <button className="ghost" aria-label="Zurück" onClick={back} disabled={nav.pos === 0} style={{ opacity: nav.pos === 0 ? 0.4 : 1 }}><Back s={24} /></button>
          <button className="ghost" aria-label="Vor" onClick={fwd} disabled={nav.pos >= nav.hist.length - 1} style={{ opacity: nav.pos >= nav.hist.length - 1 ? 0.4 : 1 }}><Fwd s={24} /></button>
          <button className="ghost" aria-label="Downloads" onClick={() => go({ k: 'downloads' })} style={{ position: 'relative' }}><Down s={22} />{active > 0 && <span className="dlcount">{active}</span>}</button>
          <button className="ghost" aria-label="Einstellungen" onClick={() => go({ k: 'settings' })}><Gear s={22} /></button>
          <div style={{ position: 'relative' }} onClick={e => e.stopPropagation()}>
            <button className={'avatar' + (prof ? ' on' : '')} aria-label="Profil" aria-haspopup="menu" aria-expanded={!!prof} onClick={() => { if (prof) setProf(null); else { setProf({ user: '', server: '', jellyfin: true }); api.profile().then(setProf).catch(() => setProf({ user: '', server: '', jellyfin: false })) } }}>{(prof?.user || 'J')[0].toUpperCase()}</button>
            {prof && <div className="prof" role="menu">
              <div className="who"><b>{prof.user || 'Tonwerk'}</b><small>{prof.jellyfin ? `Jellyfin: ${prof.server}` : 'Jellyfin nicht verbunden'}</small></div>
              <button role="menuitem" onClick={() => { setProf(null); go({ k: 'settings' }) }}>Einstellungen</button>
              <button role="menuitem" onClick={() => { setProf(null); setToastMsg('Bibliothek wird neu geladen …'); api.refresh().then(l => { setLib(l); setToastMsg('Bibliothek neu geladen') }).catch(e => setToastMsg('Neu laden fehlgeschlagen: ' + e.message)) }}>Bibliothek neu laden</button>
              <button role="menuitem" onClick={() => { setProf(null); go({ k: 'plugins' }) }}>Plugins</button>
              <button role="menuitem" onClick={() => { setProf(null); go({ k: 'import' }) }}>Von Spotify importieren</button>
              <button role="menuitem" onClick={() => { setProf(null); go({ k: 'downloads' }) }}>Downloads</button>
            </div>}
          </div>
        </div>
      </header>

      <nav className="side" aria-label="Bibliothek">
        <div className="nav">
          <button className={k === 'home' ? 'on' : ''} onClick={() => go({ k: 'home' })}><HomeI />Startseite</button>
          <button className={k === 'search' ? 'on' : ''} onClick={() => search.current?.focus()}><SearchI />Suche</button>
          <button className={k === 'library' ? 'on' : ''} onClick={() => go({ k: 'library' })}><LibI />Deine Bibliothek</button>
          <button className={k === 'liked' ? 'on' : ''} onClick={() => go({ k: 'liked' })}><Heart />Lieblingstitel</button>
          {plugPages.map(g => <button key={g.pid + g.id} title={g.pname} className={route.k === 'plugin' && route.id === g.pid && route.page === g.id ? 'on' : ''} onClick={() => go({ k: 'plugin', id: g.pid, page: g.id })}><Panel />{g.title}</button>)}
        </div>
        <div className="chips" role="group" aria-label="Filter">
          {(['alle', 'alben', 'künstler', 'playlists'] as const).map(c => <button key={c} className={'chip' + (side === c ? ' on' : '')} aria-pressed={side === c} onClick={() => setSide(c)}>{c[0].toUpperCase() + c.slice(1)}</button>)}
        </div>
        <div className="side-list" style={{ overflowY: 'auto' }}>
          {!lib && <div className="empty">Lädt …</div>}
          {sideItems.map(i => <button key={i.key} className="row-i" onClick={() => go(i.open)}><Cov id={i.cover} cls={'cov' + (i.circ ? ' round-c' : '')} w={48} name={i.title} artist={i.circ} /><div className="t"><div className="t1">{i.title}</div><div className="t2">{i.sub}</div></div></button>)}
        </div>
      </nav>

      <main className="main" ref={main} aria-label="Inhalt">{view}</main>

      {panel && <RightPanel tab={panel} setTab={setPanel} close={() => setPanel(null)} go={go} />}

      <footer className="player" aria-label="Wiedergabe">
        <div className="p-l">
          {t ? <>
            <div onDoubleClick={() => setFs(true)} title="Doppelklick: Vollbild"><Cov id={t.cover} url={t.coverUrl} w={64} name={t.title} /></div>
            <div style={{ minWidth: 0 }}><div className="t1">{t.title}</div><div className="t2"><ArtistName name={t.artist} /></div></div>
            <button className={'ghost' + (fav ? ' on' : '')} aria-label="Gefällt mir" aria-pressed={fav} onClick={() => toggleFav(t)}><Heart s={20} /></button>
          </> : <div className="t2" style={{ color: 'var(--dim)' }}>Nichts in Wiedergabe</div>}
        </div>
        <div className="p-m">
          <div className="ctl">
            <button className={'ghost' + (p.shuffle ? ' on' : '')} aria-label="Zufallswiedergabe" aria-pressed={p.shuffle} onClick={toggleShuffle}><Shuffle s={20} /></button>
            <button className="ghost" aria-label="Vorheriger Titel" onClick={previous}><Prev s={22} /></button>
            <button className="pp" aria-label={p.playing ? 'Pause' : 'Wiedergabe'} onClick={toggle}>{p.playing ? <Pause s={20} /> : <Play s={20} />}</button>
            <button className="ghost" aria-label="Nächster Titel" onClick={() => next()}><Next s={22} /></button>
            <button className={'ghost' + (p.repeat !== 'off' ? ' on' : '')} aria-label={`Wiederholen: ${p.repeat === 'off' ? 'aus' : p.repeat === 'all' ? 'alle' : 'ein Titel'}`} onClick={cycleRepeat} style={{ position: 'relative' }}>
              <Repeat s={20} />{p.repeat === 'one' && <span style={{ position: 'absolute', fontSize: 9, fontWeight: 800, top: 5, left: 9 }}>1</span>}
            </button>
          </div>
          <ProgressBar />
        </div>
        <div className="p-r">
          {p.loading && <span style={{ fontSize: 12, color: 'var(--sub)' }}>Lädt …</span>}
          {p.error && <span role="alert" style={{ fontSize: 12, color: '#ff7a72' }}>{p.error}</span>}
          <button className="ghost" aria-label="Vollbild-Player (F)" title="Vollbild (F)" onClick={() => current() && setFs(true)}><svg width={20} height={20} viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h6v2H6v4H4zM14 4h6v6h-2V6h-4zM4 14h2v4h4v2H4zM18 14h2v6h-6v-2h4z" /></svg></button>
          <button className={'ghost' + (panel === 'np' ? ' on' : '')} aria-label="Aktueller Titel" onClick={() => setPanel(v => (v === 'np' ? null : 'np'))}><Panel s={20} /></button>
          <button className={'ghost' + (panel === 'lyrics' ? ' on' : '')} aria-label="Songtext" onClick={() => setPanel(v => (v === 'lyrics' ? null : 'lyrics'))}><Mic s={20} /></button>
          <button className={'ghost' + (panel === 'queue' ? ' on' : '')} aria-label="Warteschlange" onClick={() => setPanel(v => (v === 'queue' ? null : 'queue'))}><Queue s={20} /></button>
          <button className="ghost" aria-label={p.muted ? 'Ton an' : 'Stumm'} onClick={toggleMute}>{p.muted ? <Mute s={20} /> : <Vol s={20} />}</button>
          <input type="range" className="sl vol" min={0} max={100} value={Math.round((p.muted ? 0 : p.volume) * 100)} style={{ ['--p' as string]: (p.muted ? 0 : p.volume * 100) + '%' }} aria-label="Lautstärke" onChange={e => setVolume(+e.target.value / 100)} />
        </div>
      </footer>

      <CtxMenu />
      {pal && <Suspense fallback={null}><Palette lib={lib} go={go} close={() => setPal(false)} openSettings={() => go({ k: 'settings' })} openFs={() => current() && setFs(true)} /></Suspense>}
      {fs && <Suspense fallback={null}><FullscreenPlayer onClose={() => setFs(false)} onArtist={name => { const a = lib?.artists.find(x => x.name.toLowerCase() === name.toLowerCase()); if (a) go({ k: 'artist', a }); else go({ k: 'search', q: name }) }} /></Suspense>}
      <UpdateBanner />
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </div>
  )
}

// Tonwerk – Electron-Main: Fenster, Tray, Protokoll tw://, IPC. Kein offener Port.
const diag = require('./diag')
const runLog = diag.createLog(200); runLog.hook(console)
process.on('uncaughtException', e => { try { console.error('Unbehandelter Fehler:', e && e.stack || e) } catch { /* nie stören */ } })
process.on('unhandledRejection', e => { try { console.error('Unbehandeltes Versprechen:', e && e.stack || e) } catch { /* nie stören */ } })
const { app, BrowserWindow, session, dialog, protocol, net, ipcMain, Tray, Menu, Notification, nativeImage, shell } = require('electron')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const os = require('os')
const { pathToFileURL } = require('url')

protocol.registerSchemesAsPrivileged([{ scheme: 'twplugin', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }, { scheme: 'tw', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } }])
app.commandLine.appendSwitch('enable-features', 'MediaSessionService,HardwareMediaKeyHandling')

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0) }

// macOS: Programme aus dem Dock/Finder bekommen nur einen minimalen PATH, Homebrew-Werkzeuge (yt-dlp, ffmpeg, python3) müssen ergänzt werden
if (process.platform === 'darwin') process.env.PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':')

const cfg = require('./config')
const store = require('./store')
const jf = require('./jellyfin')
const yt = require('./yt')
const dl = require('./download')
const upload = require('./upload')
const reco = require('./reco')
const lyrics = require('./lyrics')
const images = require('./images')
images.setAlbumLookup(n => { const a = lib.albums.find(x => x.artist === n); return a ? a.rawId : '' })

let win = null, tray = null, quitting = false
let lastPlayed = null
let spi = null // Spotify-Import (nach Bibliotheks-Setup initialisiert)
const COVERS = path.join(store.DIR, 'covers')
fs.mkdirSync(COVERS, { recursive: true })
const ICON = path.join(__dirname, '..', 'build', 'icon.png')

// ---------- Fenster ----------
function createWindow() {
  const b = store.kv('bounds', { width: 1480, height: 900 })
  win = new BrowserWindow({
    ...b, minWidth: 1000, minHeight: 640, backgroundColor: '#000000', title: 'Tonwerk', icon: ICON, autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, autoplayPolicy: 'no-user-gesture-required' },
  })
  win.setMenu(null)
  if (b.max) win.maximize()
  win.once('ready-to-show', () => win.show())
  const save = () => { if (!win || win.isMinimized()) return; store.setKv('bounds', { ...(win.isMaximized() ? store.kv('bounds', {}) : win.getBounds()), max: win.isMaximized() }) }
  win.on('resize', save); win.on('move', save); win.on('maximize', save); win.on('unmaximize', save)
  win.on('close', e => { if (!quitting && store.kv('trayClose', true)) { e.preventDefault(); win.hide() } })
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' } })
  const dev = process.env.TONWERK_DEV
  dev ? win.loadURL(dev) : win.loadURL('tw://app/index.html')
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 22, height: 22 }))
  tray.setToolTip('Tonwerk')
  const show = () => { win.show(); win.focus() }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Tonwerk öffnen', click: show },
    { label: 'Wiedergabe / Pause', click: () => win.webContents.send('media', 'playpause') },
    { label: 'Nächster Titel', click: () => win.webContents.send('media', 'next') },
    { label: 'Vorheriger Titel', click: () => win.webContents.send('media', 'previous') },
    { type: 'separator' }, { label: 'Beenden', click: () => { quitting = true; app.quit() } },
  ]))
  tray.on('click', () => (win.isVisible() && win.isFocused() ? win.hide() : show()))
}

app.on('second-instance', () => { if (win) { win.show(); win.focus() } })
// macOS: Klick aufs Dock-Symbol öffnet das versteckte Fenster wieder; Standardmenü für Cmd+Q, Cmd+W, Kopieren/Einfügen
app.on('activate', () => { if (win) { win.show(); win.focus() } })
function macMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' },
  ]))
}
app.on('before-quit', () => { quitting = true })

// ---------- Protokoll tw:// ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' }
const WEB = path.join(__dirname, '..', 'web', 'dist')

const cors = h => { const x = new Headers(h); x.set('Access-Control-Allow-Origin', '*'); return x }

async function audioResponse(req, id) {
  const range = req.headers.get('range')
  const d = store.download(id)
  if (d && fs.existsSync(d.path)) return net.fetch(pathToFileURL(d.path).href, { headers: range ? { range } : {} })
  let url
  if (id.startsWith('jf:')) url = await jf.rawStreamUrl(id.slice(3))
  else if (id.startsWith('yt:')) url = await yt.streamUrl(id.slice(3))
  else if (id.startsWith('plug:')) { const r = await plugins.openStream(id, range); return new Response(r.body, { status: r.status, headers: cors(r.headers) }) }
  else return new Response('', { status: 404 })
  const r = await fetch(url, { headers: range ? { range } : {} })
  return new Response(r.body, { status: r.status, headers: cors(r.headers) })
}

// Wer darf fragen? tw:// holt Bilder, Audio und Dateien im Namen der App und würde die Netzwerksperre der Plugin-Seiten umgehen.
// Die Herkunft ist erst in der Anfrage-Schicht sichtbar (nicht im Protokoll-Handler): Nur die Hauptseite der App darf tw:// ansprechen,
// Plugin-Seiten (twplugin://) und alle anderen Rahmen bekommen eine Absage, bevor etwas geladen wird.
function guardTwProtocol() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['tw://*/*'] }, (d, cb) => {
    const f = d.frame
    // Die Hauptseite lädt sich selbst (kein Rahmen vorhanden) und fragt später aus dem obersten Rahmen heraus.
    // Alles aus einem Unterrahmen (Plugin-Seiten, eingebettete Seiten) wird abgelehnt.
    const sub = !!f && f.parent !== null
    const foreignTop = !!f && f.parent === null && !String(f.url).startsWith('tw://app/') && !(process.env.TONWERK_DEV && String(f.url).startsWith(process.env.TONWERK_DEV)) && f.url !== ''
    cb({ cancel: sub || foreignTop })
  })
}

function registerProtocol() {
  guardTwProtocol()
  protocol.handle('tw', async req => {
    try {
      const u = new URL(req.url)
      if (u.host === 'app') {
        let p = decodeURIComponent(u.pathname); if (p === '/') p = '/index.html'
        const f = path.join(WEB, p)
        if (!f.startsWith(WEB) || !fs.existsSync(f)) return new Response('nicht gefunden', { status: 404 })
        return new Response(fs.readFileSync(f), { headers: { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' } })
      }
      if (u.host === 'img' || u.host === 'cover') return await images.handle(u)
      if (u.host === 'audio') return await audioResponse(req, decodeURIComponent(u.pathname.slice(1)))
    } catch (e) { return new Response(String(e.message), { status: 502 }) }
    return new Response('', { status: 404 })
  })
}

// ---------- Bibliothek ----------
let lib = { tracks: [], albums: [], artists: [], playlists: [] }
let libReady = null

async function refreshLib() {
  if (!jf.enabled()) return lib
  const [tracks, albums, artists, playlists] = await Promise.all([jf.allTracks(), jf.albums(), jf.artists(), jf.playlists()])
  lib = { tracks, albums, artists, playlists }
  store.cset('lib', lib)
  return lib
}
function loadLib() {
  const c = store.cget('lib'); if (c) lib = c.v          // sofortiger Start mit letztem Stand
  libReady = refreshLib().catch(e => { console.error('Bibliothek:', diag.why(e)); return lib })
  return libReady
}

const lpl = require('./localpl')(store, () => lib)
const spm = require('./spmatch')
// Bibliothek für die UI: Jellyfin-Playlists mit gemischten Tonwerk-Playlists zusammenführen (verknüpfte Jellyfin-Listen ausblenden)
const smart = require('./smart')
const smartRules = () => store.kv('smartPlaylists', [])
const smartTracks = r => smart.evaluate(r, lib.tracks, store.events(), allFavs())
const plCovers = () => store.kv('plCovers', {})
const covKey = t => (t.coverUrl ? 'url:' + encodeURIComponent(t.coverUrl) : t.cover)
const coverIds = tracks => { const out = [], seen = new Set(); for (const t of tracks) { const k = covKey(t); if (k && !seen.has(k)) { seen.add(k); out.push(k); if (out.length >= 4) break } } return out }
const plCoverId = (id, title, covers = []) => { const c = plCovers()[id]; return 'plc:' + id + ':' + (c ? c.v : 0) + '-' + crypto.createHash('md5').update(title + covers.join('|')).digest('hex').slice(0, 6) }
const smartSummaries = () => smartRules().map(r => { const t = smartTracks(r); return { id: r.id, rawId: r.id, title: r.title, count: t.length, cover: plCoverId(r.id, r.title, coverIds(t)), smart: true } })
const withCover = p => (plCovers()[p.id] ? { ...p, cover: plCoverId(p.id, p.title) } : p)
const libOut = () => {
  const hide = lpl.linked()
  return { ...lib, playlists: [
    ...lib.playlists.filter(p => !hide.has(p.rawId)).map(withCover),
    ...lpl.summaries().map(p => ({ ...p, cover: plCoverId(p.id, p.title, coverIds(lpl.tracks(p.id))) })),
    ...smartSummaries(),
  ] }
}

// Vorschläge: kommen nie von selbst in die Bibliothek, nur per "+" (Genre-Mixes aus den Favoriten und die Standard-Regeln)
function suggestions() {
  const have = new Set(smartRules().map(r => r.title.toLowerCase()))
  const favs = new Set(allFavs()), cnt = new Map(), nameOf = new Map()
  for (const t of lib.tracks) if (favs.has(t.id)) for (const g of (t.genres || []).slice(0, 2)) { const k = g.toLowerCase(); cnt.set(k, (cnt.get(k) || 0) + 1); if (!nameOf.has(k)) nameOf.set(k, g) }
  const mixes = [...cnt].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => ({ title: `${nameOf.get(k)} Mix`, all: true, conds: [{ f: 'genre', op: 'has', v: k }], sort: 'zufall', limit: 50 }))
  return [...mixes, ...smart.PRESETS].filter(r => !have.has(r.title.toLowerCase())).map(r => ({ ...r, id: 'sg:' + crypto.createHash('md5').update(r.title).digest('hex').slice(0, 8) }))
}
const suggestionsFull = () => suggestions().map(r => { const t = smartTracks(r); return { id: r.id, rawId: r.id, title: r.title, count: t.length, cover: plCoverId(r.id, r.title, coverIds(t)), smart: true, rule: r } }).filter(s => s.count > 0)
const ruleOf = id => smartRules().find(r => r.id === id) || suggestions().find(r => r.id === id) || {}
// einmalig: früher ungefragt angelegte Vorschläge (sp:seed*) aus der Bibliothek entfernen
if (!store.kv('smartMigrated2', false)) { store.setKv('smartPlaylists', smartRules().filter(r => !String(r.id).startsWith('sp:seed'))); store.setKv('smartMigrated2', true) }

images.setPlaylistLookup(id => {
  const r = ruleOf(id); const rule = r.id ? r : null; const l = lpl.get(id); const j = lib.playlists.find(x => x.id === id); const t = rule || l || j
  if (!t) return null
  const c = plCovers()[id]
  return { title: t.title, file: c && c.file, covers: coverIds(rule ? smartTracks(rule) : l ? lpl.tracks(id) : []) }
})
function dropCover(id) { const m = plCovers(); if (m[id]) { try { fs.unlinkSync(m[id].file) } catch { /* schon weg */ } delete m[id]; store.setKv('plCovers', m) } }
// ---------- Discord-Status ("Hört …") ----------
const discord = require('./discord').create({ log: m => console.log(m) })
const coverFinder = require('./covers').create({
  store,
  fetchJson: async u => { const r = await fetch(u, { headers: { 'User-Agent': 'Tonwerk/1.0' }, signal: AbortSignal.timeout(5000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() },
  ytSearch: q => yt.search(q),
})
const discordCfg = () => ({ enabled: store.kv('discordOn', false) === true, appId: String(store.kv('discordAppId', '') || ''), socket: String(store.kv('discordSocket', '') || '') })
let dState = { track: null, playing: false, pos: 0, dur: 0, at: 0 }, dSeq = 0
const coverMemo = new Map()                                              // Titel-ID -> aufgelöste Adresse ('' = keine gefunden), nur im Speicher
const dNow = () => ({ ...dState, pos: dState.pos + (dState.playing ? (Date.now() - dState.at) / 1000 : 0) })   // Position zum Sendezeitpunkt
async function pushDiscord() {
  const my = ++dSeq, st = dState
  if (!st.track) return discord.update({ track: null })
  const id = st.track.id
  if (coverMemo.has(id)) return discord.update({ ...dNow(), cover: coverMemo.get(id) })
  // Neuer Titel: kurz auf das Cover warten (gemerkte Cover kommen sofort). So erscheint der Status nicht erst ohne und dann mit Cover.
  const p = coverFinder.resolve(st.track).catch(() => '').then(c => { coverMemo.set(id, c); if (coverMemo.size > 300) coverMemo.delete(coverMemo.keys().next().value); return c })
  const fast = await Promise.race([p, new Promise(r => setTimeout(() => r(null), 1500))])
  if (my !== dSeq) return                                                // inzwischen ein neuerer Stand: der kümmert sich selbst darum
  if (fast !== null) return discord.update({ ...dNow(), cover: fast })
  discord.update({ ...dNow(), cover: '' })                               // die Suche dauert länger: erst ohne Cover zeigen, Cover danach nachreichen
  p.then(c => { if (c && dState.track && dState.track.id === id) discord.update({ ...dNow(), cover: c }) })
}
const plugins = require('./plugins')({
  store, dataDir: store.DIR, getWin: () => win, notifyUI: () => win && win.webContents.send('plugins'),
  // Daten für Plugin-Seiten mit Berechtigung "library" / "history": nur Metadaten, nie Zugangsdaten
  getLibrary: () => {
    const l = libOut()
    return { tracks: l.tracks.map(t => ({ id: t.id, src: t.src, title: t.title, artist: t.artist, albumArtist: t.albumArtist, album: t.album, albumId: t.albumId, duration: t.duration, year: t.year, genres: t.genres, track: t.track, plays: t.plays, fav: t.fav, created: t.created, cover: t.cover })), albums: l.albums, artists: l.artists, playlists: l.playlists }
  },
  getHistory: () => store.events(),
})
const isTw = s => String(s).startsWith('tw:')

const trackMap = () => new Map(lib.tracks.map(t => [t.id, t]))
let ytLikes = []
async function loadYtLikes() {
  const c = store.cget('ytlikes'); if (c) ytLikes = c.v
  if (!cfg.YT_COOKIES) return
  try { ytLikes = await yt.likes(300); store.cset('ytlikes', ytLikes) } catch (e) { console.error('YT-Likes:', diag.why(e, 160)) }
}

function signals() {
  const tm = trackMap()
  const liked = new Set(store.kv('favs', []))
  // YouTube-Likes auf Bibliothek abbilden (Titel+Künstler)
  const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const idx = new Map(lib.tracks.map(t => [norm(t.title) + '|' + norm(t.albumArtist), t.id]))
  for (const l of ytLikes) { const id = idx.get(norm(l.title) + '|' + norm(l.artist.replace(/ - Topic$/, ''))); if (id) liked.add(id) }
  const sig = reco.signalsFrom(lib.tracks, [...liked].filter(id => tm.has(id)), store.events())
  const pos = [...sig.values()].filter(s => s.w > 0).length
  let starter = false
  if (pos < 8) { // kaum Hördaten: Starter-Profil aus den größten Künstlern der Bibliothek (wird im UI ausgewiesen)
    starter = true
    const cnt = new Map(); lib.tracks.forEach(t => cnt.set(t.albumArtist, (cnt.get(t.albumArtist) || 0) + 1))
    const top = [...cnt].sort((a, b) => b[1] - a[1]).slice(0, 8).map(x => x[0])
    lib.tracks.filter(t => top.includes(t.albumArtist)).forEach(t => { if (!sig.has(t.id)) sig.set(t.id, { w: 0.5, ts: Date.now() - 20 * 86400000 }) })
  }
  return { sig, starter }
}

const slim = t => t
const day = () => new Date().toISOString().slice(0, 10)

function home() {
  const { sig, starter } = signals()
  const idx = reco.buildIndex(lib.tracks)
  const tm = trackMap()
  const recentIds = []
  for (const e of store.events().slice().reverse()) if (e.type !== 'skip' && !recentIds.includes(e.tid)) recentIds.push(e.tid)
  const recent = recentIds.slice(0, 12).map(id => tm.get(id)).filter(Boolean)
  const newest = lib.albums.slice().sort((a, b) => (b.created || '').localeCompare(a.created || '')).slice(0, 14)
  const prof = reco.profile(idx, sig)
  const disc = reco.rank(idx, prof, new Set([...sig].filter(([, s]) => s.w > 0).map(([id]) => id))).slice(0, 40)
  const rnd = reco.seeded('disc' + day())
  const picks = reco.shuffle(disc.map(r => r.t), rnd).slice(0, 20).map(t => ({ ...t, why: reco.why(idx, sig, t) }))
  return {
    starter, playlists: libOut().playlists, suggestions: suggestionsFull(),
    recent, newest, discoveries: { id: 'disc', title: 'Entdeckungen der Woche', sub: 'Neu für dich, passend zu deinem Geschmack', tracks: picks },
  }
}

function localRadio(seed) {
  const idx = reco.buildIndex(lib.tracks)
  const t = trackMap().get(seed); if (!t) return []
  const prof = reco.profile(idx, new Map([[seed, { w: 3, ts: Date.now() }]]))
  const rnd = reco.seeded(seed + Date.now())
  const top = reco.rank(idx, prof, new Set([seed])).slice(0, 80).map(r => r.t)
  return reco.shuffle(top, rnd).slice(0, 40)
}

// ---------- IPC ----------
const H = (name, fn) => ipcMain.handle(name, async (_e, ...a) => { try { return { ok: await fn(...a) } } catch (e) { return { err: e.message } } })

// ---------- Einrichtung (eigener Server) ----------
H('setupProbe', url => jf.probe(url))
H('setupLogin', async (url, user, pass) => {
  const r = await jf.login(url, user, pass)
  cfg.save({ JELLYFIN_URL: r.url, JELLYFIN_TOKEN: r.token, JELLYFIN_USERID: r.userId })
  jf.resetBase(); lib = { tracks: [], albums: [], artists: [], playlists: [] }
  libReady = refreshLib().catch(e => { console.error('Bibliothek:', diag.why(e)); return lib })
  return { user: r.user, server: r.url }
})
H('setupStorage', async (mode, o = {}) => {
  const keep = {}; for (const k of ['SYNC_BACKEND', 'SYNC_DIR', 'MUSIC_DIR', 'SYNC_HOST', 'SYNC_KEY', 'SYNC_REMOTE_DIR']) keep[k] = cfg[k]
  const undo = () => cfg.save({ TONWERK_SYNC_BACKEND: keep.SYNC_BACKEND, TONWERK_SYNC_DIR: keep.SYNC_DIR, TONWERK_MUSIC_DIR: keep.MUSIC_DIR, TONWERK_SYNC_HOST: keep.SYNC_HOST, TONWERK_SYNC_KEY: keep.SYNC_KEY, TONWERK_SYNC_REMOTE_DIR: keep.SYNC_REMOTE_DIR })
  if (mode === 'local') { const d = o.dir || cfg.MUSIC_DIR; fs.mkdirSync(d, { recursive: true }); fs.accessSync(d, fs.constants.W_OK); cfg.save({ TONWERK_SYNC_BACKEND: 'local', TONWERK_MUSIC_DIR: d }); return { dir: d } }
  if (mode === 'dir') { if (!o.dir) throw new Error('Ordner fehlt'); fs.accessSync(o.dir, fs.constants.W_OK); cfg.save({ TONWERK_SYNC_BACKEND: 'dir', TONWERK_SYNC_DIR: o.dir }); return { dir: o.dir } }
  if (mode === 'ssh') {
    const host = String(o.host || '').trim(), key = String(o.key || '').trim(), dir = String(o.dir || '').trim()
    if (!upload.HOST_OK.test(host)) throw new Error('Server ungültig. Erwartet wird „benutzer@host“ oder „host“.')
    if (!key || !fs.existsSync(key)) throw new Error('Schlüsseldatei nicht gefunden')
    if (!dir.startsWith('/')) throw new Error('Zielordner muss ein absoluter Pfad sein, zum Beispiel /media/musik')
    cfg.save({ TONWERK_SYNC_BACKEND: 'ssh', TONWERK_SYNC_HOST: host, TONWERK_SYNC_KEY: key, TONWERK_SYNC_REMOTE_DIR: dir })
    const r = await upload.check()
    if (!r.ok) { undo(); throw new Error(r.reason || 'Server nicht erreichbar') }
    return { dir }
  }
  cfg.save({ TONWERK_SYNC_BACKEND: '' }); return {}
})
H('pickFile', async () => { const r = await dialog.showOpenDialog(win, { title: 'SSH-Schlüssel wählen', defaultPath: path.join(os.homedir(), '.ssh'), properties: ['openFile', 'showHiddenFiles'] }); return r.canceled ? '' : r.filePaths[0] })
H('pickSocket', async () => {
  const x = process.env.XDG_RUNTIME_DIR || ''
  const r = await dialog.showOpenDialog(win, { title: 'Discord-Socket oder Ordner wählen', defaultPath: x || undefined, properties: ['openFile', 'openDirectory', 'showHiddenFiles'] })
  return r.canceled || !r.filePaths[0] ? '' : r.filePaths[0]
})
H('pickDir', async () => { const r = await dialog.showOpenDialog(win, { title: 'Ordner wählen', properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? '' : r.filePaths[0] })
// ---------- Diagnose und Update-Hinweis ----------
const installKind = () => (process.env.APPIMAGE ? 'AppImage' : app.isPackaged ? 'Paket' : 'Quellcode')
H('diagnose', async () => {
  const [ytdlp, ffmpeg, python, pylibs] = await Promise.all([diag.probe(cfg.YTDLP, ['--version']), diag.probe('ffmpeg', ['-version']), diag.probe('python3', ['--version']), diag.probe('python3', ['-c', 'import ytmusicapi, mutagen; print("ytmusicapi und mutagen vorhanden")'])])
  const pl = await Promise.resolve(plugins.summary())
  const rep = diag.buildReport({
    version: app.getVersion(), install: installKind(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
    distro: diag.distro(), platform: process.platform, release: require('os').release(), arch: process.arch, cpus: require('os').cpus().length, memGb: Math.round(require('os').totalmem() / 1073741824),
    session: process.env.XDG_SESSION_TYPE || '', desktop: process.env.XDG_CURRENT_DESKTOP || '', locale: app.getLocale(),
    jellyfin: jf.enabled(), tracks: lib.tracks.length, sync: cfg.SYNC_BACKEND === 'pct' ? 'ssh' : cfg.SYNC_BACKEND,
    discord: { ...discordCfg(), ...discord.status() },
    tools: { ytdlp, ffmpeg, python, pylibs }, plugins: pl,
    log: runLog.lines(),                                              // nur Meldungen der App selbst; Plugin-Protokolle liegen getrennt und gehören nie in den Bericht
  })
  return rep
})
H('diagnoseCopy', text => { const { clipboard } = require('electron'); clipboard.writeText(String(text || '').slice(0, 60000)); return true })
let updateCache = { at: 0, v: null }
H('updateCheck', async force => {
  if (!force && updateCache.v && Date.now() - updateCache.at < 6 * 3600 * 1000) return updateCache.v
  const fetchJson = async u => { const r = await fetch(u, { headers: { 'User-Agent': 'Tonwerk/' + app.getVersion(), Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) }); let body = null; try { body = await r.json() } catch { /* leer */ } return { status: r.status, body } }
  const r = await require('./updates').check({ fetchJson, current: app.getVersion() })
  if (r.state !== 'error') updateCache = { at: Date.now(), v: r }
  return r
})
H('openRelease', url => { const u = require('./updates').releaseUrl(url) || require('./updates').FALLBACK_PAGE; shell.openExternal(u); return true })
// Autoupdate (electron-updater): nur im gepackten AppImage, sonst Hinweis statt Fehler
const autoUpd = require('./autoupdate').create({
  updater: (() => { if (!app.isPackaged || !process.env.APPIMAGE) return null; try { return require('electron-updater').autoUpdater } catch { return null } })(),
  version: app.getVersion(), packaged: app.isPackaged, appimage: !!process.env.APPIMAGE,
  send: st => { if (win && !win.isDestroyed()) win.webContents.send('autoupdate', st) },
  enabled: () => store.kv('updateCheck', true) !== false,
  log: m => console.log('[autoupdate]', m),
})
H('autoUpdateState', () => autoUpd.state())
H('autoUpdateCheck', () => autoUpd.check(true))
H('autoUpdateInstall', () => { quitting = true; const ok = autoUpd.install(); if (!ok) quitting = false; return ok })
H('fullscreen', on => { win.setFullScreen(!!on); return win.isFullScreen() })
H('cfg', () => ({ jellyfin: jf.enabled(), musicDir: cfg.MUSIC_DIR, sync: upload.configured(), syncBackend: cfg.SYNC_BACKEND === 'pct' ? 'ssh' : cfg.SYNC_BACKEND, syncTarget: cfg.SYNC_BACKEND === 'dir' ? cfg.SYNC_DIR : (cfg.SYNC_BACKEND === 'pct' || cfg.SYNC_BACKEND === 'ssh') ? `${cfg.SYNC_HOST}:${cfg.SYNC_REMOTE_DIR}` : '', version: app.getVersion() }))
H('profile', async () => {
  if (!jf.enabled()) return { jellyfin: false, server: '', user: '' }
  let host = ''; try { host = new URL(cfg.JELLYFIN_URL).host } catch { host = cfg.JELLYFIN_URL }
  let user = ''; try { user = (await jf.api(`/Users/${cfg.JELLYFIN_USERID}`)).Name || '' } catch { /* offline */ }
  return { jellyfin: true, server: host, user }
})
H('library', async () => { if (!lib.tracks.length) await libReady; return libOut() })
H('libraryRefresh', async () => { await refreshLib(); return libOut() })
H('albumTracks', id => jf.albumTracks(id.slice(3)))
H('artistInfo', id => jf.artistInfo(id.slice(3)))
H('artistTracks', id => jf.artistTracks(id.slice(3)))
H('playlistTracks', id => (/^(sp|sg):/.test(id) ? smartTracks(ruleOf(id)) : isTw(id) ? lpl.tracks(id) : jf.playlistTracks(id.slice(3))))
const plSync = async r => { await refreshLib(); return r }
H('plCreate', async (name, ids) => plSync(await jf.playlistCreate(name, ids.map(i => i.replace(/^jf:/, '')))))
H('plAdd', async (pl, ids) => isTw(pl) ? lpl.addTracks(pl, ids.map(i => lib.tracks.find(t => t.id === i)).filter(Boolean)) : plSync(await jf.playlistAdd(pl.replace(/^jf:/, ''), ids.map(i => i.replace(/^jf:/, '')))))
H('plRemove', async (pl, entries) => isTw(pl) ? lpl.removeAt(pl, entries) : plSync(await jf.playlistRemove(pl.replace(/^jf:/, ''), entries)))
H('plRename', async (pl, name) => pl.startsWith('sp:') ? store.setKv('smartPlaylists', smartRules().map(r => (r.id === pl ? { ...r, title: name } : r))) : isTw(pl) ? (lpl.rename(pl, name), (lpl.get(pl) || {}).jfId && jf.playlistRename(lpl.get(pl).jfId, name).catch(() => {})) : plSync(await jf.playlistRename(pl.replace(/^jf:/, ''), name)))
H('plDelete', async id => {
  if (id.startsWith('sp:')) store.setKv('smartPlaylists', smartRules().filter(r => r.id !== id))
  else if (isTw(id)) { const p = lpl.get(id); if (p && p.jfId) await jf.playlistDelete(p.jfId).catch(e => { if (!/404/.test(e.message)) throw e }); lpl.remove(id) }
  else await jf.playlistDelete(id.slice(3))
  dropCover(id); if (!id.startsWith('sp:')) await refreshLib()
  return libOut()
})
H('plCreateLocal', (name, tracks) => { const id = 'tw:' + Date.now().toString(36); lpl.upsert({ id, title: name, jfId: '', cover: '', items: [] }); if (tracks && tracks.length) lpl.addTracks(id, tracks); return id })
H('plAddTracks', (pl, tracks) => lpl.addTracks(pl, tracks))
H('plCoverPick', async id => {
  const r = await dialog.showOpenDialog(win, { title: 'Cover wählen', properties: ['openFile'], filters: [{ name: 'Bilder', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })
  if (r.canceled || !r.filePaths[0]) return false
  const src = r.filePaths[0]; if (fs.statSync(src).size > 15 * 1024 * 1024) throw new Error('Bild ist größer als 15 MB')
  const dir = path.join(store.DIR, 'plcovers'); fs.mkdirSync(dir, { recursive: true })
  dropCover(id)
  const file = path.join(dir, crypto.createHash('sha1').update(id).digest('hex') + path.extname(src).toLowerCase())
  fs.copyFileSync(src, file)
  const m = plCovers(); m[id] = { file, v: Date.now().toString(36) }; store.setKv('plCovers', m)
  return true
})
H('plCoverReset', id => { dropCover(id); return true })
H('dlMany', tracks => dl.enqueueMany((tracks || []).filter(t => t.src === 'yt'), lib.tracks))
H('home', async () => { if (!lib.tracks.length) await libReady; return home() })
H('search', async q => {
  const ql = q.toLowerCase()
  const local = lib.tracks.filter(t => (t.title + ' ' + t.artist + ' ' + t.album).toLowerCase().includes(ql)).slice(0, 25)
  const albums = lib.albums.filter(a => (a.title + ' ' + a.artist).toLowerCase().includes(ql)).slice(0, 12)
  const artists = lib.artists.filter(a => a.name.toLowerCase().includes(ql)).slice(0, 8)
  let ytr = []; try { ytr = await yt.search(q) } catch (e) { console.error('YT-Suche:', diag.why(e)) }
  const have = t => dl.isDuplicate(t, lib.tracks)
  ytr = ytr.map(t => ({ ...t, inLib: have(t) }))
  return { tracks: local, albums, artists, yt: ytr }
})
H('searchYt', async q => {
  const [ytr, pl] = await Promise.all([yt.search(q).catch(e => { console.error('YT-Suche:', diag.why(e)); return [] }), plugins.searchSources(q).catch(() => [])])
  return [...ytr.map(t => ({ ...t, inLib: dl.isDuplicate(t, lib.tracks) })), ...pl]
})
H('ytAlbum', bid => yt.album(bid))
H('radio', async id => {
  if (id.startsWith('yt:')) return (await yt.radio(id.slice(3))).filter(t => t.id !== id)
  const mix = localRadio(id); if (mix.length) return mix
  return []
})
H('event', (tid, artist, type, pos, dur, title, album) => {
  { const t = lib.tracks.find(x => x.id === tid) || lastPlayed; if (t && t.id === tid) plugins.trackEnd(t, pos, dur, type) }
  store.addEvent(tid, artist, type, pos, dur, title, album); if (tid.startsWith('jf:') && type === 'complete') jf.markPlayed(tid.slice(3)).catch(() => {}) })
// Stream-URLs der nächsten YouTube-Titel schon auflösen, bevor sie dran sind
H('prefetch', ids => yt.prefetch((ids || []).filter(i => String(i).startsWith('yt:')).map(i => i.slice(3)).slice(0, 4)))
H('jfStart', id => jf.reportStart(id.slice(3)).catch(() => {}))
// Favoriten = lokale Liste + Jellyfin-Favoriten (damit auch dort gesetzte Favoriten sichtbar/entfernbar sind)
const allFavs = () => { const f = new Set(store.kv('favs', [])); for (const t of lib.tracks) if (t.fav) f.add(t.id); return [...f] }
H('favs', async () => { await Promise.race([libReady, new Promise(r => setTimeout(r, 4000))]).catch(() => {}); return allFavs() })
H('fav', async (t, on) => {
  plugins.favorite(t, on)
  const f = new Set(store.kv('favs', [])); on ? f.add(t.id) : f.delete(t.id); store.setKv('favs', [...f])
  const lt = lib.tracks.find(x => x.id === t.id); if (lt) lt.fav = on
  if (t.id.startsWith('jf:')) jf.setFav(t.id.slice(3), on).catch(() => {})
  if (t.src === 'yt') { const ft = store.kv('favTracks', []).filter(x => x.id !== t.id); if (on) ft.push(t); store.setKv('favTracks', ft) }
  if (on) store.addEvent(t.id, t.artist, 'like', 0, 0, t.title, t.album)
  return allFavs()
})
// YouTube-Titel unter den Favoriten (Jellyfin-Version hat Vorrang, sobald vorhanden und favorisiert)
H('favTracks', () => {
  const idx = spm.buildIdx(lib.tracks); const favs = new Set(allFavs())
  return store.kv('favTracks', []).filter(t => { const lt = spm.find(idx, { t: t.title, a: (t.artist || '').split(',')[0], al: '', d: 0 }); return !(lt && favs.has(lt.id)) })
})
// Künstlerprofil von YouTube Music: echte Hörerzahlen, Top-Titel, Veröffentlichungen. Nur Anzeige, nichts wird geladen.
H('artistYt', async name => {
  const key = 'artyt:' + name.toLowerCase(); const c = store.cget(key); let r
  if (c && Date.now() - c.ts < 86400000) r = c.v
  else {
    const known = [...new Set([...lib.tracks.filter(t => t.albumArtist === name || (t.artist || '').split(', ').includes(name)).map(t => t.title), ...lib.albums.filter(a => a.artist === name).map(a => a.title)])]
    r = await yt.artistYt(name, known); store.cset(key, r)
  }
  if (!r) return null
  const idx = spm.buildIdx(lib.tracks)
  const have = new Set(lib.albums.filter(a => a.artist === name).map(a => spm.nt(a.title)))
  return {
    ...r,
    songs: r.songs.map(s => { const lt = spm.find(idx, { t: s.title, a: name, al: s.album, d: s.duration }); return { t: lt || { ...s, inLib: dl.isDuplicate(s, lib.tracks) }, vid: s.rawId, inLib: !!lt } }),
    albums: r.albums.filter(a => !have.has(spm.nt(a.title))), // nur, was Jellyfin noch nicht hat
  }
})
H('ytViews', async ids => {
  const out = {}, need = []
  for (const id of ids) { const c = store.cget('views:' + id); if (c && Date.now() - c.ts < 43200000 && c.v) out[id] = c.v; else need.push(id) }
  if (need.length) { const r = await yt.views(need); for (const [id, n] of Object.entries(r)) { out[id] = n; if (n) store.cset('views:' + id, n) } }
  return out
})
H('smartList', () => ({ rules: smartRules(), presets: suggestionsFull() }))
H('smartSave', r => { const a = smartRules(); const rule = { ...r, id: r.id || 'sp:' + Date.now().toString(36) }; const i = a.findIndex(x => x.id === rule.id); i >= 0 ? (a[i] = rule) : a.push(rule); store.setKv('smartPlaylists', a); return rule })
H('smartDelete', id => { store.setKv('smartPlaylists', smartRules().filter(r => r.id !== id)); return true })
H('smartPreview', r => { const t = smartTracks(r); return { count: t.length, sample: t.slice(0, 5).map(x => `${x.artist} – ${x.title}`) } })
H('kv', (k, d) => store.kv(k, d))
H('setKv', (k, v) => store.setKv(k, v))
H('lyrics', async t => (await plugins.lyricsFor(t)) || lyrics.get(t))
H('dlEnqueue', t => dl.enqueue(t, lib.tracks))
H('dlState', () => dl.state())
H('dlRetry', tid => dl.retry(tid))
H('syncCheck', () => upload.check())
H('dlList', () => store.downloads().map(d => ({ ...JSON.parse(d.meta || '{}'), path: d.path })))
H('openFolder', p => shell.showItemInFolder(p))
H('scan', () => jf.scan())
H('discordConfig', () => ({ ...discordCfg(), ...discord.status(), found: discord.found() }))
H('discordSet', o => {
  if (o && 'enabled' in o) store.setKv('discordOn', !!o.enabled)
  if (o && 'appId' in o) { const id = String(o.appId || '').trim(); if (id && !require('./discord').APP_ID.test(id)) throw new Error('Die Application-ID besteht aus 17 bis 20 Ziffern'); store.setKv('discordAppId', id) }
  if (o && 'socket' in o) {                                                // '' = automatisch, sonst ein Socket oder ein Ordner mit Sockets
    const p = String(o.socket || '').trim()
    if (p) { if (!path.isAbsolute(p) || p.includes('\0')) throw new Error('Bitte einen vollständigen Pfad angeben'); if (!require('./discord').resolveTarget(p).length) throw new Error('An diesem Pfad gibt es keinen Discord-Socket') }
    store.setKv('discordSocket', p)
  }
  discord.configure(discordCfg()); if (discordCfg().enabled) pushDiscord(); return { ...discordCfg(), ...discord.status(), found: discord.found() }
})
H('discordState', st => {                                                // Player meldet Titel, Zustand, Position
  const t = st && st.track ? { id: st.track.id, src: st.track.src, title: st.track.title, artist: st.track.artist, album: st.track.album, duration: st.track.duration, coverUrl: st.track.coverUrl } : null
  const same = t && dState.track && dState.track.id === t.id
  dState = { track: t, playing: !!(st && st.playing), pos: Number(st && st.pos) || 0, dur: Number(st && st.dur) || 0, at: Date.now() }
  if (discordCfg().enabled) pushDiscord(); return same
})
H('playing', t => { if (t) { lastPlayed = t; plugins.trackStart(t) } win && win.setTitle(t ? `${t.title} · ${t.artist}` : 'Tonwerk') })
H('notify', (title, body) => { if (Notification.isSupported()) new Notification({ title, body, icon: ICON }).show() })
// ---------- Spotify-Import ----------
const spImp = () => spi || (spi = require('./spimport')({ store, jf, yt, dl, lpl, getLib: () => lib, refreshLib, emit: (ch, v) => win && win.webContents.send(ch, v) }))
H('spPick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Spotify-Export wählen (CSV von Exportify oder JSON aus dem Datenexport)', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Spotify-Export', extensions: ['csv', 'json'] }] })
  return r.canceled ? [] : r.filePaths
})
H('spAnalyze', (files, opts) => spImp().analyze(files, opts))
H('spStart', opts => spImp().start(opts))
H('spState', () => spImp().summary())
H('spClear', () => spImp().clear())
H('spFinalize', () => spImp().finalize())
H('ytLikesCount', () => ytLikes.length)

dl.onChange((tid, s) => {
  win && win.webContents.send('dl', tid, s)
  if (spi) spi.onDl(tid, s)
  if (s.notify && Notification.isSupported()) new Notification({ title: 'Download fertig', body: s.notify, icon: ICON }).show()
})

app.whenReady().then(() => {
  registerProtocol(); loadLib().then(() => loadYtLikes())
  if (process.platform === 'darwin') macMenu()
  createWindow(); createTray()
  setTimeout(() => dl.resumePending(), 4000)
  setTimeout(() => spImp().resume(), 8000)
  setTimeout(() => yt.warm(), 3000)
  plugins.startAll()
  discord.configure(discordCfg())
  autoUpd.start()
})
app.on('before-quit', () => { autoUpd.stop(); plugins.stopAll(); discord.close() })
app.on('window-all-closed', () => {})

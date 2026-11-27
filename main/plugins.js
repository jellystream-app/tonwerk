// Plugin-System. Jedes Plugin läuft in einem eigenen, unsichtbaren Fenster ohne Node-Zugriff (sandbox), mit eigener Session:
//  - kein Dateizugriff, kein Prozessstart
//  - jede direkte Netzwerkanfrage des Plugins wird blockiert; Netz nur über tw.fetch, und nur zu den Hosts, die das Plugin angemeldet hat und die der Benutzer bei der Installation bestätigt hat
//  - Ereignisse, Songtexte und Quellen nur, wenn die passende Berechtigung bestätigt wurde
// Paketformat: .twplugin = gzip(JSON { manifest, files: { "pfad": "text" } }). Marktplatz = JSON-Index mit Download-Link und SHA-256.
const { BrowserWindow, session, ipcMain, dialog } = require('electron')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.html': 'text/html', '.md': 'text/plain', '.txt': 'text/plain' }

const { util: U } = require('./plugins_util')
const { API, ID_RE, ALLOWED_EXT, readPackage, parseManifest, cleanCss, checkUrl, guardedFetch } = U

// ---------- Manager ----------
module.exports = function create({ store, dataDir, getWin, notifyUI, getLibrary, getHistory }) {
  const DIR = path.join(dataDir, 'plugins'); fs.mkdirSync(DIR, { recursive: true })
  const wins = new Map()   // id -> { win, ready, crashes, source }
  const byWc = new Map()   // webContents.id -> id
  const logs = new Map()   // id -> [ {t, level, text} ]
  const pending = new Map(); let rid = 0
  const staged = new Map() // token -> { manifest, files, sha256, origin }
  let current = {}         // lastTrackId für track:start-Entprellung

  const enabled = () => store.kv('pluginsEnabled', {})
  const grants = () => store.kv('pluginGrants', {})
  const values = () => store.kv('pluginSettings', {})
  const log = (id, level, text) => { const a = logs.get(id) || []; a.push({ t: Date.now(), level, text: String(text).slice(0, 500) }); if (a.length > 200) a.shift(); logs.set(id, a) }

  function readInstalled() {
    const out = []
    for (const id of fs.readdirSync(DIR)) {
      const dir = path.join(DIR, id)
      try { if (!fs.statSync(dir).isDirectory()) continue; out.push({ ...parseManifest(JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'))), dir }) }
      catch (e) { out.push({ id, name: id, version: '', permissions: [], settings: [], dir, error: String(e.message).slice(0, 200) }) }
    }
    return out
  }
  const find = id => readInstalled().find(p => p.id === id)
  const settingsOf = p => { const v = values()[p.id] || {}; const o = {}; for (const s of p.settings || []) o[s.key] = v[s.key] !== undefined ? v[s.key] : s.default; return o }
  // Berechtigungen gelten nur, wenn der Benutzer sie bestätigt hat und das Plugin nichts Neues verlangt
  const granted = p => { const g = grants()[p.id] || []; return p.permissions.filter(x => g.includes(x)) }
  const complete = p => p.permissions.every(x => (grants()[p.id] || []).includes(x))

  // ----- Fenster pro Plugin -----
  function start(p) {
    stop(p.id)
    if (!p.main || p.error || !complete(p)) return
    const ses = session.fromPartition('tw-plugin-' + p.id)
    ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(twplugin|devtools):/i.test(d.url) }))
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false)); ses.setPermissionCheckHandler(() => false)
    ses.protocol.handle('twplugin', req => serveFile(p, req))
    const win = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, session: ses, preload: path.join(__dirname, 'plugin_preload.js'), backgroundThrottling: false, webSecurity: true, devTools: !!process.env.TONWERK_DEV_PLUGINS } })
    const wc = win.webContents; byWc.set(wc.id, p.id)
    const rec = { win, ready: false, crashes: wins.get(p.id)?.crashes || 0, source: '' }; wins.set(p.id, rec)
    wc.setWindowOpenHandler(() => ({ action: 'deny' })); wc.on('will-navigate', e => e.preventDefault())
    wc.on('console-message', (_e, level, msg) => log(p.id, level >= 3 ? 'error' : 'info', msg))
    wc.on('did-finish-load', () => { rec.ready = true; wc.send('plugin:init', settingsOf(p)) })
    wc.on('render-process-gone', () => { rec.ready = false; log(p.id, 'error', 'Plugin-Prozess beendet'); if (rec.crashes++ < 3) setTimeout(() => { const q = find(p.id); if (q && enabled()[p.id]) start(q) }, 1500) })
    win.loadURL(`twplugin://${p.id}/__host.html`)
    log(p.id, 'info', `gestartet (v${p.version})`)
  }
  function stop(id) {
    const r = wins.get(id); if (!r) return
    for (const [k, v] of byWc) if (v === id) byWc.delete(k)
    try { r.win.destroy() } catch { /* weg */ }
    wins.delete(id)
    for (const [k, w] of pending) if (w.id === id) { pending.delete(k); w.rej(new Error('Plugin gestoppt')) }
  }
  function serveFile(p, req) {
    const u = new URL(req.url); let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '')
    if (rel === '__host.html') return new Response(`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src twplugin:"><script src="${encodeURI(p.main)}"></script>`, { headers: { 'Content-Type': 'text/html' } })
    const f = path.resolve(p.dir, rel)
    if (!f.startsWith(p.dir + path.sep) || !ALLOWED_EXT.has(path.extname(f)) || !fs.existsSync(f)) return new Response('nicht gefunden', { status: 404 })
    return new Response(fs.readFileSync(f), { headers: { 'Content-Type': MIME[path.extname(f)] || 'text/plain' } })
  }
  function callPlugin(id, kind, arg, timeout = 10000) {
    const r = wins.get(id); if (!r || !r.ready) return Promise.reject(new Error('Plugin läuft nicht'))
    return new Promise((res, rej) => {
      const k = ++rid; const t = setTimeout(() => { pending.delete(k); rej(new Error('Zeitüberschreitung')) }, timeout)
      pending.set(k, { id, res: v => { clearTimeout(t); res(v) }, rej: e => { clearTimeout(t); rej(e) } })
      r.win.webContents.send('plugin:call', k, kind, arg)
    })
  }

  // ----- IPC aus den Plugin-Fenstern (Absender wird über die webContents-ID bestimmt, nicht über Angaben des Plugins) -----
  const who = e => byWc.get(e.sender.id)
  ipcMain.on('plugin:reply', (e, k, ok, v) => { const w = pending.get(k); if (!w || who(e) !== w.id) return; pending.delete(k); ok ? w.res(v) : w.rej(new Error(String(v))) })
  ipcMain.on('plugin:log', (e, level, text) => { const id = who(e); if (id) log(id, level === 'error' ? 'error' : 'info', text) })
  ipcMain.on('plugin:source', (e, o) => { const id = who(e); const r = id && wins.get(id); if (r) r.source = String(o && o.label || id).slice(0, 40) })
  ipcMain.handle('plugin:fetch', async (e, url, opts) => {
    const id = who(e); const p = id && find(id); if (!p) return { err: 'Unbekanntes Plugin' }
    try { return await guardedFetch(granted(p), String(url), opts || {}) } catch (x) { log(id, 'error', `tw.fetch: ${x.message}`); return { err: x.message } }
  })

  // ----- Eigener Speicher je Plugin (bis 1 MB, JSON) -----
  const STORE_MAX = 1024 * 1024
  const dataKey = id => 'pluginData:' + id
  function storageOp(id, op, key, value) {
    const d = store.kv(dataKey(id), {})
    if (op === 'keys') return Object.keys(d)
    key = String(key == null ? '' : key); if (!key || key.length > 200) throw new Error('Schlüssel ungültig (1 bis 200 Zeichen)')
    if (op === 'get') return Object.prototype.hasOwnProperty.call(d, key) ? d[key] : null
    if (op === 'remove') { delete d[key]; store.setKv(dataKey(id), d); return true }
    if (op === 'set') {
      let json; try { json = JSON.stringify(value) } catch { throw new Error('Wert ist nicht als JSON speicherbar') }
      if (json === undefined) throw new Error('Wert ist nicht als JSON speicherbar')
      const next = { ...d, [key]: JSON.parse(json) }
      if (JSON.stringify(next).length > STORE_MAX) throw new Error('Speicher des Plugins ist voll (höchstens 1 MB)')
      store.setKv(dataKey(id), next); return true
    }
    throw new Error('Unbekannte Speicheraktion')
  }

  const saveAt = new Map()
  // ----- Plugin-Seiten: eigene HTML-Seiten im abgeschotteten Rahmen -----
  const pageCsp = id => { const o = `twplugin://${id}`; return `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' ${o}; style-src 'unsafe-inline' ${o}; img-src data: blob: ${o} tw://img; font-src data: ${o}; media-src data: blob: ${o}; connect-src ${o}; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'` }
  const inject = (html, tag) => {
    for (const re of [/<head[^>]*>/i, /<html[^>]*>/i, /<!doctype[^>]*>/i]) { const m = re.exec(html); if (m) return html.slice(0, m.index + m[0].length) + tag + html.slice(m.index + m[0].length) }
    return tag + html
  }
  function servePage(req) {
    const u = new URL(req.url); const id = u.hostname
    const p = ID_RE.test(id) ? find(id) : null
    const no = code => new Response('nicht verfügbar', { status: code })
    if (!p || p.error || !enabled()[id] || !complete(p)) return no(404)
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '')
    const hdr = ct => ({ 'Content-Type': ct, 'Content-Security-Policy': pageCsp(id), 'X-Content-Type-Options': 'nosniff', 'X-DNS-Prefetch-Control': 'off', 'Referrer-Policy': 'no-referrer', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' })
    if (rel === '__bridge.js') return new Response(fs.readFileSync(path.join(__dirname, 'plugin_page_bridge.js')), { headers: hdr('text/javascript; charset=utf-8') })
    if (!rel || rel.split('/').some(x => x.startsWith('__') || x.startsWith('.'))) return no(404)
    const f = path.resolve(p.dir, rel)
    if (!f.startsWith(p.dir + path.sep) || !ALLOWED_EXT.has(path.extname(f))) return no(404)
    let real; try { real = fs.realpathSync(f); if (!fs.statSync(real).isFile()) return no(404) } catch { return no(404) }
    if (!real.startsWith(fs.realpathSync(p.dir) + path.sep)) return no(404)
    const ext = path.extname(f)
    if (ext === '.html') return new Response(inject(fs.readFileSync(real, 'utf8'), `<script src="twplugin://${id}/__bridge.js"></script>`), { headers: hdr('text/html; charset=utf-8') })
    return new Response(fs.readFileSync(real), { headers: hdr((MIME[ext] || 'text/plain') + (ext === '.svg' ? '' : '; charset=utf-8')) })
  }
  // Anfragen der Seite an die App (nur aus der Hauptoberfläche, nie aus Plugin-Fenstern oder Rahmen)
  async function pageCall(id, method, args) {
    const p = ID_RE.test(String(id)) ? find(id) : null
    if (!p || p.error || !enabled()[p.id] || !complete(p)) throw new Error('Plugin ist nicht aktiv')
    const g = granted(p), need = perm => { if (!g.includes(perm)) throw new Error(`Berechtigung „${perm}“ fehlt im Plugin`) }
    const a = Array.isArray(args) ? args : []
    switch (method) {
      case 'hello': return { permissions: p.permissions, settings: settingsOf(p) }
      case 'library': need('library'); return getLibrary()
      case 'history': { need('history'); const o = a[0] || {}; const since = Number(o.since) || 0, limit = Math.min(50000, Math.max(1, Number(o.limit) || 20000)); return getHistory().filter(e => e.ts >= since).slice(-limit) }
      case 'fetch': return guardedFetch(g, String(a[0]), a[1] || {})
      case 'storage.get': return storageOp(p.id, 'get', a[0])
      case 'storage.set': return storageOp(p.id, 'set', a[0], a[1])
      case 'storage.remove': return storageOp(p.id, 'remove', a[0])
      case 'storage.keys': return storageOp(p.id, 'keys')
      case 'save': {
        if (Date.now() - (saveAt.get(p.id) || 0) < 2000) throw new Error('Zu viele Speicheranfragen, bitte kurz warten')
        saveAt.set(p.id, Date.now()) // Der Benutzer wählt Ziel und Namen im Systemdialog, das Plugin sieht den Pfad nie
        const name = String(a[0] || 'export.txt').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 100) || 'export.txt'
        const text = String(a[1] == null ? '' : a[1]); if (text.length > 5 * 1024 * 1024) throw new Error('Datei ist zu groß (höchstens 5 MB)')
        const r = await dialog.showSaveDialog(getWin(), { title: `${p.name}: Datei speichern`, defaultPath: name })
        if (r.canceled || !r.filePath) return false
        fs.writeFileSync(r.filePath, text, 'utf8'); return true
      }
      case 'log': log(p.id, 'info', String(a[0])); return true
      default: throw new Error('Unbekannte Methode')
    }
  }
  ipcMain.handle('pluginPageCall', async (e, id, method, args) => {
    if (!getWin() || e.sender !== getWin().webContents || e.senderFrame !== e.sender.mainFrame) return { err: 'nicht erlaubt' }
    try { return { ok: await pageCall(id, method, args) } } catch (x) { return { err: x.message } }
  })
  ipcMain.handle('plugin:storage', (e, op, key, value) => { const id = who(e); if (!id) return { err: 'Unbekanntes Plugin' }; try { return { ok: storageOp(id, op, key, value) } } catch (x) { return { err: x.message } } })

  // Schutz der Seiten im Hauptfenster: kein Navigieren der Rahmen ins Netz, keine Berechtigungsanfragen aus Rahmen
  function guardWindow() {
    const win = getWin(); if (!win) return
    win.webContents.on('will-frame-navigate', e => {
      if (e.isMainFrame || e.isSameDocument) return
      let ok = false
      try { const to = new URL(e.url); const cur = e.frame && e.frame.url && e.frame.url !== 'about:blank' ? new URL(e.frame.url) : null; ok = to.protocol === 'twplugin:' && (!cur || (cur.protocol === 'twplugin:' && cur.host === to.host)) } catch { ok = false }
      if (!ok) { e.preventDefault(); const id = (() => { try { return new URL(e.frame.url).hostname } catch { return '' } })(); if (id) log(id, 'error', 'Navigation blockiert: ' + String(e.url).slice(0, 80)) }
    })
    win.webContents.session.setPermissionRequestHandler((_wc, _perm, cb, d) => cb(!!(d && d.isMainFrame)))
    win.webContents.session.setPermissionCheckHandler((_wc, _perm, _o, d) => !!(d && d.isMainFrame))
    win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  }

  // ----- Ereignisse -----
  function emit(ev, payload) {
    for (const [id, r] of wins) { if (!r.ready) continue; const p = find(id); if (p && granted(p).includes('events')) r.win.webContents.send('plugin:event', ev, payload) }
  }
  const slim = t => t && ({ id: t.id, title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, duration: t.duration, year: t.year, src: t.src })
  const hasListeners = () => { for (const [id, r] of wins) if (r.ready) { const p = find(id); if (p && granted(p).includes('events')) return true } return false }

  async function lyricsFor(t) {
    for (const [id, r] of wins) {
      if (!r.ready) continue; const p = find(id); if (!p || !granted(p).includes('lyrics')) continue
      try {
        const v = await callPlugin(id, 'lyrics', slim(t), 10000)
        if (v && (Array.isArray(v.synced) && v.synced.length || typeof v.plain === 'string' && v.plain)) return { synced: (v.synced || []).filter(x => typeof x.t === 'number' && typeof x.s === 'string'), plain: String(v.plain || '') }
      } catch (e) { log(id, 'error', 'lyrics: ' + e.message) }
    }
    return null
  }
  async function searchSources(q) {
    const out = []
    await Promise.all([...wins].map(async ([id, r]) => {
      if (!r.ready || !r.source) return; const p = find(id); if (!p || !granted(p).includes('source')) return
      try {
        const list = await callPlugin(id, 'search', String(q), 9000)
        for (const x of (Array.isArray(list) ? list : []).slice(0, 25)) {
          if (!x || !x.id || !x.title) continue
          out.push({ id: `plug:${id}:${x.id}`, src: 'plug', rawId: String(x.id), plugin: id, source: r.source, title: String(x.title).slice(0, 200), artist: String(x.artist || '').slice(0, 200), albumArtist: String(x.artist || '').slice(0, 200), album: String(x.album || '').slice(0, 200), duration: Math.round(Number(x.duration) || 0), year: Number(x.year) || 0, genres: [], track: 0, plays: 0, fav: false, cover: 'plug:' + id, coverUrl: typeof x.coverUrl === 'string' && /^https:\/\//.test(x.coverUrl) ? x.coverUrl : '' })
        }
      } catch (e) { log(id, 'error', 'search: ' + e.message) }
    }))
    return out
  }
  // Stream einer Plugin-Quelle: Plugin liefert die Adresse, Tonwerk holt sie (nur freigegebene Hosts)
  async function openStream(fullId, range) {
    const m = /^plug:([a-z0-9-]+):(.+)$/.exec(fullId); if (!m) throw new Error('Ungültige ID')
    const p = find(m[1]); if (!p || !granted(p).includes('source')) throw new Error('Quelle nicht freigegeben')
    const v = await callPlugin(p.id, 'resolve', m[2], 15000)
    const url = typeof v === 'string' ? v : v && v.url
    return guardedFetch(granted(p), url, { headers: range ? { range } : {} }, { stream: true })
  }

  // ----- Installation -----
  function stage(buf, origin, expectSha) {
    const sha = crypto.createHash('sha256').update(buf).digest('hex')
    if (expectSha && sha !== String(expectSha).toLowerCase()) throw new Error('Prüfsumme stimmt nicht überein, Installation abgebrochen')
    const pkg = readPackage(buf)
    if (pkg.manifest.theme) cleanCss(pkg.files[pkg.manifest.theme])
    const token = crypto.randomBytes(12).toString('hex'); staged.set(token, { ...pkg, sha256: sha, origin })
    if (staged.size > 5) staged.delete(staged.keys().next().value)
    const cur = find(pkg.manifest.id)
    return { token, manifest: pkg.manifest, sha256: sha, origin, installedVersion: cur ? cur.version : '', files: Object.keys(pkg.files).length }
  }
  function install(token) {
    const s = staged.get(token); if (!s) throw new Error('Installation abgelaufen, bitte neu starten')
    staged.delete(token)
    const dir = path.join(DIR, s.manifest.id), tmp = dir + '.neu'
    fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true })
    fs.writeFileSync(path.join(tmp, 'plugin.json'), JSON.stringify(s.manifest, null, 2))
    for (const [name, text] of Object.entries(s.files)) { const f = path.join(tmp, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text) }
    fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir)
    const g = grants(); g[s.manifest.id] = s.manifest.permissions; store.setKv('pluginGrants', g)
    const e = enabled(); e[s.manifest.id] = true; store.setKv('pluginsEnabled', e)
    const p = find(s.manifest.id); stop(p.id); start(p); notifyUI()
    return p.id
  }
  function remove(id) {
    if (!ID_RE.test(id)) throw new Error('Ungültige ID')
    stop(id); fs.rmSync(path.join(DIR, id), { recursive: true, force: true })
    for (const k of ['pluginsEnabled', 'pluginGrants', 'pluginSettings']) { const o = store.kv(k, {}); delete o[id]; store.setKv(k, o) }
    store.setKv(dataKey(id), {})
    session.fromPartition('tw-plugin-' + id).clearStorageData().catch(() => {}); logs.delete(id); notifyUI()
  }
  function toggle(id, on) {
    const p = find(id); if (!p) throw new Error('Plugin nicht gefunden')
    const e = enabled(); e[id] = !!on; store.setKv('pluginsEnabled', e)
    on ? start(p) : stop(id); notifyUI()
  }
  function setSetting(id, key, value) {
    const p = find(id); const def = p && p.settings.find(s => s.key === key); if (!def) throw new Error('Unbekannte Einstellung')
    const v = values(); v[id] = { ...(v[id] || {}), [key]: def.type === 'toggle' ? !!value : String(value ?? '').slice(0, 500) }; store.setKv('pluginSettings', v)
    const r = wins.get(id); if (r && r.ready) r.win.webContents.send('plugin:settings', settingsOf(p))
  }

  // ----- Marktplatz -----
  const registries = () => [...new Set([...(process.env.TONWERK_REGISTRY ? [process.env.TONWERK_REGISTRY] : []), ...store.kv('registries', [])])]
  async function market() {
    const installed = new Map(readInstalled().map(p => [p.id, p])); const out = [], errors = []
    for (const url of registries()) {
      try {
        const u = new URL(url); if (u.protocol !== 'https:') throw new Error('nur https')
        const r = await fetch(u.href, { signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error('HTTP ' + r.status)
        const j = await r.json(); if (!j || j.version !== 1 || !Array.isArray(j.plugins)) throw new Error('kein gültiger Index')
        for (const e of j.plugins.slice(0, 500)) {
          try {
            if (!ID_RE.test(e.id) || typeof e.name !== 'string' || typeof e.download !== 'string' || !/^[0-9a-f]{64}$/i.test(e.sha256 || '')) continue
            const d = new URL(e.download, u); if (d.protocol !== 'https:') continue
            const cur = installed.get(e.id)
            out.push({ id: e.id, name: e.name.slice(0, 60), version: String(e.version || '').slice(0, 20), description: String(e.description || '').slice(0, 300), author: String(e.author || '').slice(0, 80), permissions: Array.isArray(e.permissions) ? e.permissions.filter(x => typeof x === 'string').slice(0, 20) : [], download: d.href, sha256: e.sha256.toLowerCase(), registry: u.host, installed: cur ? cur.version : '' })
          } catch { /* Eintrag überspringen */ }
        }
      } catch (e) { errors.push(`${url}: ${e.message}`) }
    }
    return { plugins: out, errors, registries: registries() }
  }
  async function stageUrl(entry) {
    const u = new URL(entry.download); if (u.protocol !== 'https:') throw new Error('Nur https-Downloads sind erlaubt')
    const r = await fetch(u.href, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('Download fehlgeschlagen (HTTP ' + r.status + ')')
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 4 * 1024 * 1024) throw new Error('Paket ist zu groß')
    const s = stage(buf, u.host, entry.sha256)
    if (s.manifest.id !== entry.id) throw new Error('Paket passt nicht zum Index-Eintrag')
    return s
  }

  // ----- IPC für die Oberfläche -----
  const H = (name, fn) => ipcMain.handle(name, async (_e, ...a) => { try { return { ok: await fn(...a) } } catch (e) { return { err: e.message } } })
  H('pluginList', () => readInstalled().map(p => ({ id: p.id, name: p.name, version: p.version, description: p.description || '', author: p.author || '', license: p.license || '', homepage: p.homepage || '', permissions: p.permissions, settings: p.settings, values: p.error ? {} : settingsOf(p), enabled: !!enabled()[p.id], running: !!(wins.get(p.id) && wins.get(p.id).ready), needsApproval: !p.error && !complete(p), theme: !!p.theme, pages: p.pages || [], source: (wins.get(p.id) || {}).source || '', error: p.error || '' })))
  H('pluginPick', async () => {
    const r = await dialog.showOpenDialog(getWin(), { title: 'Plugin wählen', properties: ['openFile'], filters: [{ name: 'Tonwerk-Plugin', extensions: ['twplugin'] }] })
    if (r.canceled || !r.filePaths[0]) return null
    if (fs.statSync(r.filePaths[0]).size > 4 * 1024 * 1024) throw new Error('Datei ist zu groß')
    return stage(fs.readFileSync(r.filePaths[0]), 'Datei', '')
  })
  H('pluginStageUrl', entry => stageUrl(entry))
  if (process.env.TONWERK_DEV_PLUGINS) H('pluginStageFile', file => stage(fs.readFileSync(String(file)), 'Datei', ''))  // nur für Entwicklung und Tests
  H('pluginInstall', token => install(token))
  H('pluginApprove', id => { const p = find(id); if (!p) throw new Error('Plugin nicht gefunden'); const g = grants(); g[id] = p.permissions; store.setKv('pluginGrants', g); if (enabled()[id]) { stop(id); start(p) } notifyUI(); return true })
  H('pluginToggle', (id, on) => toggle(id, on))
  H('pluginRemove', id => remove(id))
  H('pluginSetting', (id, key, v) => setSetting(id, key, v))
  H('pluginLogs', id => (logs.get(id) || []).slice(-100))
  H('pluginMarket', () => market())
  H('pluginRegistries', () => registries())
  H('pluginAddRegistry', url => { const u = new URL(String(url).trim()); if (u.protocol !== 'https:') throw new Error('Nur https-Adressen sind erlaubt'); store.setKv('registries', [...new Set([...store.kv('registries', []), u.href])]); return true })
  H('pluginRemoveRegistry', url => { store.setKv('registries', store.kv('registries', []).filter(x => x !== url)); return true })
  // :root im Theme wird auf :root[data-look] angehoben, damit es die eingebauten Looks (gleiche Spezifität, später geladen) sicher überschreibt
  const liftRoot = css => css.replace(/(^|[}\s,])(:root|html)(?=\s*[{,])/g, '$1:root[data-look]')
  H('pluginThemes', () => readInstalled().filter(p => !p.error && p.theme && enabled()[p.id]).map(p => { try { return liftRoot(cleanCss(fs.readFileSync(path.join(p.dir, p.theme), 'utf8'))) } catch { return '' } }).join('\n'))
  H('pluginSources', () => [...wins].filter(([, r]) => r.ready && r.source).length)

  return {
    summary() { return readInstalled().map(x => ({ id: x.id, version: x.version || '', enabled: !!enabled()[x.id], running: !!(wins.get(x.id) && wins.get(x.id).ready), permissions: x.permissions || [], error: x.error || '' })) },
    startAll() { session.defaultSession.protocol.handle('twplugin', servePage); guardWindow(); for (const p of readInstalled()) if (enabled()[p.id] && !p.error) start(p) },
    stopAll() { for (const id of [...wins.keys()]) stop(id) },
    trackStart(t) { if (!t || current.id === t.id || !hasListeners()) { if (t) current.id = t.id; return } current.id = t.id; emit('track:start', { track: slim(t) }) },
    trackEnd(t, played, duration, kind) { if (hasListeners()) emit('track:end', { track: slim(t), played: Math.round(played || 0), duration: Math.round(duration || t.duration || 0), completed: kind === 'complete' }) },
    favorite(t, on) { if (hasListeners()) emit('favorite', { track: slim(t), on: !!on }) },
    lyricsFor, searchSources, openStream, readPackage, parseManifest, cleanCss, guardedFetch, checkUrl,
  }
}

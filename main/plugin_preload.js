// Preload im Plugin-Fenster: stellt die kleine, bewusst begrenzte API "tw" bereit. Kein Node, kein Electron-Zugriff für das Plugin.
const { contextBridge, ipcRenderer } = require('electron')

const listeners = new Map()   // Ereignis -> [fn]
const settingFns = []
let handlers = { lyrics: null, search: null, resolve: null }
let settings = {}

const safe = fn => { try { return fn() } catch (e) { ipcRenderer.send('plugin:log', 'error', String(e && e.message || e)) } }

ipcRenderer.on('plugin:init', (_e, s) => { settings = s || {} })
ipcRenderer.on('plugin:settings', (_e, s) => { settings = s || {}; settingFns.forEach(f => safe(() => f({ ...settings }))) })
ipcRenderer.on('plugin:event', (_e, ev, payload) => (listeners.get(ev) || []).forEach(f => safe(() => f(payload))))
ipcRenderer.on('plugin:call', async (_e, k, kind, arg) => {
  try {
    const h = handlers[kind]; if (!h) throw new Error('Nicht unterstützt')
    ipcRenderer.send('plugin:reply', k, true, await h(arg))
  } catch (e) { ipcRenderer.send('plugin:reply', k, false, String(e && e.message || e)) }
})

contextBridge.exposeInMainWorld('tw', {
  apiVersion: 1,
  // tw.on('track:start' | 'track:end' | 'favorite', fn)  (Berechtigung "events")
  on(ev, fn) { if (typeof fn !== 'function') return; const a = listeners.get(ev) || []; a.push(fn); listeners.set(ev, a) },
  // tw.fetch(url, { method, headers, body }) -> { status, headers, body }  (Berechtigung "network:<host>")
  async fetch(url, opts) { const r = await ipcRenderer.invoke('plugin:fetch', String(url), opts || {}); if (r && r.err) throw new Error(r.err); return r },
  // tw.lyrics(async track => ({ synced: [{ t, s }], plain }) | null)  (Berechtigung "lyrics")
  lyrics(fn) { handlers.lyrics = fn },
  // tw.source({ label, search: async q => [...], resolve: async id => url })  (Berechtigung "source")
  source(o) { if (!o || typeof o.search !== 'function' || typeof o.resolve !== 'function') throw new Error('tw.source braucht search und resolve'); handlers.search = o.search; handlers.resolve = o.resolve; ipcRenderer.send('plugin:source', { label: o.label }) },
  // tw.storage.get/set/remove/keys: eigener Speicher (bis 1 MB), gemeinsam mit den Seiten des Plugins
  storage: Object.freeze((() => { const q = async (op, k, v) => { const r = await ipcRenderer.invoke('plugin:storage', op, k, v); if (r && r.err) throw new Error(r.err); return r.ok }; return { get: k => q('get', String(k)), set: (k, v) => q('set', String(k), v), remove: k => q('remove', String(k)), keys: () => q('keys') } })()),
  settings: { get: () => ({ ...settings }), onChange(fn) { if (typeof fn === 'function') settingFns.push(fn) } },
  log: (...a) => ipcRenderer.send('plugin:log', 'info', a.map(String).join(' ')),
})

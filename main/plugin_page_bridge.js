// Brücke für Plugin-Seiten. Wird von Tonwerk in jede Plugin-Seite eingefügt und läuft IM abgeschotteten Rahmen der Seite.
// Die Seite hat keinen Zugriff auf die App, nur auf dieses Objekt. Jede Anfrage geht per postMessage an die App, die Rechte prüft.
(() => {
  'use strict'
  const parentWin = window.parent
  const pending = new Map(); let seq = 0
  const playerFns = [], settingFns = []
  let settings = {}, theme = {}, perms = []

  const safe = (f, v) => { try { f(v) } catch (e) { console.error(e) } }
  const call = (method, ...args) => new Promise((res, rej) => {
    const id = ++seq; pending.set(id, { res, rej })
    parentWin.postMessage({ tw: 1, id, method, args }, '*')
    setTimeout(() => { if (pending.delete(id)) rej(new Error('Zeitüberschreitung')) }, 60000)
  })
  const applyTheme = t => {
    theme = t || {}
    const r = document.documentElement
    for (const [k, v] of Object.entries(theme)) if (k.startsWith('--')) r.style.setProperty(k, v)
    if (theme.colorScheme) r.style.colorScheme = theme.colorScheme
  }

  window.addEventListener('message', e => {
    if (e.source !== parentWin) return
    const m = e.data; if (!m || m.tw !== 1) return
    if (m.push) {
      if (m.push === 'player') playerFns.forEach(f => safe(f, m.value))
      else if (m.push === 'settings') { settings = m.value || {}; settingFns.forEach(f => safe(f, { ...settings })) }
      else if (m.push === 'theme') applyTheme(m.value)
      return
    }
    const w = pending.get(m.id); if (!w) return
    pending.delete(m.id); m.ok ? w.res(m.value) : w.rej(new Error(m.error || 'Fehler'))
  })

  const ready = call('hello').then(info => { settings = info.settings || {}; perms = info.permissions || []; applyTheme(info.theme); return { permissions: perms.slice(), settings: { ...settings } } })

  window.tw = Object.freeze({
    apiVersion: 1,
    ready,
    // Cover als data:-Adresse (Berechtigung "library"). Nur Bild-IDs aus der Bibliothek ("jf:…"), nie Adressen. size: 64, 128, 300, 400 oder 640
    image: (id, size) => call('image', String(id), Number(size) || 128),
    // Daten (Berechtigung "library" bzw. "history")
    library: () => call('library'),
    history: opts => call('history', opts || {}),
    // Netzwerk (Berechtigung "network:<host>")
    fetch: (url, opts) => call('fetch', String(url), opts || {}),
    // Wiedergabe lesen (Berechtigung "player") und steuern (Berechtigung "control")
    player: Object.freeze({
      state: () => call('player.state'),
      on: fn => { if (typeof fn === 'function') playerFns.push(fn) },
    }),
    control: Object.freeze({
      play: id => call('control.play', String(id)),
      toggle: () => call('control.toggle'),
      next: () => call('control.next'),
      previous: () => call('control.previous'),
      seek: sec => call('control.seek', Number(sec)),
      volume: v => call('control.volume', Number(v)),
      queue: id => call('control.queue', String(id)),
      playNext: id => call('control.playNext', String(id)),
    }),
    // Datei speichern: der Benutzer wählt Ziel im Systemdialog, die Seite sieht den Pfad nie (höchstens 5 MB Text)
    save: (name, text) => call('save', String(name), String(text)),
    // Hintergrundmusik (Berechtigung "audio"): spielt einen Titel aus der Bibliothek auf einem eigenen Kanal. Die Wiedergabe des Benutzers wird pausiert
    // und beim Beenden fortgesetzt, Warteschlange und Hörverlauf bleiben unberührt. from = Startsekunde. Wechsel zwischen Titeln blendet über.
    sound: Object.freeze({
      play: (id, opts) => call('sound.play', String(id), Math.max(0, Number((opts || {}).from) || 0)),
      stop: () => call('sound.stop'),
    }),
    // eigener Speicher des Plugins (bis 1 MB), bleibt über Neustarts erhalten
    storage: Object.freeze({
      get: key => call('storage.get', String(key)),
      set: (key, value) => call('storage.set', String(key), value),
      remove: key => call('storage.remove', String(key)),
      keys: () => call('storage.keys'),
    }),
    settings: Object.freeze({ get: () => ({ ...settings }), onChange: fn => { if (typeof fn === 'function') settingFns.push(fn) } }),
    theme: () => ({ ...theme }),
    log: (...a) => { call('log', a.map(String).join(' ')).catch(() => {}) },
  })
})()

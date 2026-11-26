// Discord Rich Presence ("Hört …" mit Cover und Zeitleiste), direkt über den lokalen IPC-Socket des Discord-Clients.
// Protokoll laut offizieller Dokumentation (developers/topics/rpc): 8-Byte-Kopf (Opcode, Länge, je 32 Bit little endian) + JSON.
// Dieses Modul kennt kein Electron und lässt sich mit einem nachgebauten Socket testen.
const net = require('net')
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 }
const MIN_GAP = 4000                 // Mindestabstand zwischen zwei Aktualisierungen (vorsichtig gewählt, die Doku nennt kein Limit)
const PAUSE_CLEAR = 15000            // so lange bleibt ein pausierter Titel sichtbar, danach verschwindet der Status
const APP_ID = /^\d{17,20}$/

// ---------- Textfelder: Discord erwartet 2 bis 128 Zeichen (aus der Praxis bekannt, in der Doku nicht angegeben) ----------
const fit = (s, max = 128) => {
  s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!s) return ''
  if (s.length > max) s = s.slice(0, max - 1).trimEnd() + '…'
  return s.length < 2 ? s + ' ' : s
}

// ---------- Bilder: nur öffentliche Bild-Hosts, nie Adressen des eigenen Servers ----------
// Discord holt das Bild über seinen Medien-Proxy. Eine Adresse mit Zugangsschlüssel (Jellyfin) darf deshalb nie hierher gelangen.
const IMG_HOSTS = [/(^|\.)mzstatic\.com$/i, /(^|\.)googleusercontent\.com$/i, /(^|\.)ggpht\.com$/i, /(^|\.)ytimg\.com$/i]
function publicImage(u) {
  let x; try { x = new URL(String(u)) } catch { return '' }
  if (x.protocol !== 'https:' || x.username || x.password || x.port || !IMG_HOSTS.some(r => r.test(x.hostname))) return ''
  if (x.search && /(token|api_key|apikey|key=|sig=|auth)/i.test(x.search)) return ''
  return x.href.length <= 256 ? x.href : ''
}
const sized = (u, px = 512) => String(u).replace(/=w\d+-h\d+[^?]*$/, `=w${px}-h${px}-l90-rj`).replace(/=s\d+[^?]*$/, `=s${px}`).replace(/\/\d+x\d+bb\.(jpg|png)$/i, `/${px}x${px}bb.$1`)

// ---------- Aktivität ----------
function buildActivity(t, playing, pos, dur, cover, now = Date.now()) {
  if (!t || !t.title) return null
  const a = { type: 2, details: fit(t.title), instance: false }          // 2 = Listening ("Hört …")
  const artist = fit(String(t.artist || '').split(',').slice(0, 3).join(', '))
  if (artist) a.state = artist
  const img = publicImage(cover)
  const album = fit(t.album || '')
  if (img) a.assets = { large_image: img, ...(album ? { large_text: album } : {}) }
  const d = Number(dur) || Number(t.duration) || 0, p = Math.max(0, Number(pos) || 0)
  if (playing && d > 0) { const start = Math.round(now - p * 1000); a.timestamps = { start, end: start + Math.round(d * 1000) } }   // Start und Ende ergeben die Zeitleiste
  else if (playing) a.timestamps = { start: Math.round(now - p * 1000) }
  return a
}

// ---------- Verbindung ----------
function candidates(extra) {
  const x = process.env.XDG_RUNTIME_DIR
  const dirs = [extra, process.env.TONWERK_DISCORD_IPC_DIR, x, x && path.join(x, 'app/com.discordapp.Discord'), x && path.join(x, 'app/com.discordapp.DiscordCanary'), x && path.join(x, 'snap.discord'), process.env.TMPDIR, process.env.TMP, process.env.TEMP, '/tmp']
  const out = []
  for (const d of [...new Set(dirs.filter(Boolean))]) for (let n = 0; n < 10; n++) out.push(path.join(d, `discord-ipc-${n}`))
  return out
}
const frame = (op, obj) => { const j = Buffer.from(JSON.stringify(obj), 'utf8'); const h = Buffer.alloc(8); h.writeUInt32LE(op, 0); h.writeUInt32LE(j.length, 4); return Buffer.concat([h, j]) }

function create({ log = () => {}, dir } = {}) {
  let cfg = { enabled: false, appId: '' }
  let sock = null, ready = false, status = 'aus', err = ''
  let retry = null, retryMs = 5000, want = null /* gewünschte Aktivität oder null */, sent = undefined, lastSend = 0, flushT = null, pauseT = null, closed = false
  const waiting = new Map()

  const setStatus = (s, e = '') => { status = s; err = e }
  const reset = () => { clearTimeout(retry); retry = null; clearTimeout(flushT); flushT = null; clearTimeout(pauseT); pauseT = null }

  function disconnect() {
    ready = false; sent = undefined
    if (sock) { const s = sock; sock = null; s.removeAllListeners(); s.on('error', () => {}); try { s.end() } catch { /* weg */ } try { s.destroy() } catch { /* weg */ } }
  }
  function scheduleRetry(ms) {
    if (closed || !cfg.enabled || !APP_ID.test(cfg.appId) || retry) return
    retry = setTimeout(() => { retry = null; connect() }, ms); if (retry.unref) retry.unref()
    retryMs = Math.min(60000, Math.max(ms, retryMs) * (ms >= retryMs ? 2 : 1))
  }
  function connect() {
    if (closed || sock || !cfg.enabled || !APP_ID.test(cfg.appId)) return
    setStatus('suche')
    const list = candidates(dir); let i = 0
    const next = () => {
      if (closed || !cfg.enabled) return
      if (i >= list.length) { setStatus('suche', 'Discord nicht gefunden'); return scheduleRetry(retryMs) }
      const p = list[i++]
      try { if (!fs.statSync(p).isSocket()) return next() } catch { return next() }
      const s = net.createConnection(p); let buf = Buffer.alloc(0), opened = false
      sock = s
      s.on('connect', () => { opened = true; s.write(frame(OP.HANDSHAKE, { v: 1, client_id: cfg.appId })) })
      s.on('data', d => {
        buf = Buffer.concat([buf, d])
        while (buf.length >= 8) {
          const op = buf.readUInt32LE(0), len = buf.readUInt32LE(4)
          if (len > 1 << 20) { disconnect(); return scheduleRetry(retryMs) }
          if (buf.length < 8 + len) break
          let msg = null; try { msg = JSON.parse(buf.slice(8, 8 + len).toString('utf8')) } catch { /* ignorieren */ }
          buf = buf.slice(8 + len)
          onFrame(op, msg)
        }
      })
      s.on('error', () => { if (sock === s && !opened) { sock = null; next() } })
      s.on('close', () => { if (sock === s) { disconnect(); if (status === 'verbunden') setStatus('suche', 'Verbindung getrennt'); scheduleRetry(retryMs) } })
    }
    next()
  }
  function onFrame(op, msg) {
    if (op === OP.PING) return sock && sock.write(frame(OP.PONG, msg || {}))
    if (op === OP.CLOSE) {
      const text = msg && msg.message ? String(msg.message).slice(0, 80) : 'Discord hat die Verbindung beendet'
      const bad = msg && (msg.code === 4000 || /client/i.test(text))
      disconnect(); setStatus('fehler', text); log('Discord: ' + text); return scheduleRetry(bad ? 60000 : retryMs)
    }
    if (op !== OP.FRAME || !msg) return
    if (msg.evt === 'READY') { ready = true; retryMs = 5000; setStatus('verbunden'); log('Discord: verbunden'); sent = undefined; lastSend = 0; if (want) flush(true); return }
    if (msg.nonce && waiting.has(msg.nonce)) { waiting.delete(msg.nonce); if (msg.evt === 'ERROR') { log('Discord lehnte den Status ab: ' + String((msg.data && msg.data.message) || '').slice(0, 120)); sent = undefined } }
  }

  // ---------- Senden: nur das Neueste, mit Mindestabstand ----------
  // Gleich ist auch, was sich nur um Rundungen der Zeit unterscheidet (unter 1,5 s Abweichung auf der Zeitleiste)
  const same = (a, b) => {
    if (a === b) return true
    if (!a || !b) return false
    const strip = x => { const { timestamps, ...rest } = x; return JSON.stringify(rest) }
    if (strip(a) !== strip(b)) return false
    const ta = a.timestamps, tb = b.timestamps
    if (!ta && !tb) return true
    if (!ta || !tb) return false
    return Math.abs((ta.start || 0) - (tb.start || 0)) < 1500 && Math.abs((ta.end || 0) - (tb.end || 0)) < 1500
  }
  function flush(now) {
    clearTimeout(flushT); flushT = null
    if (!ready || !sock) return
    if (sent !== undefined && same(sent, want)) return
    const wait = MIN_GAP - (Date.now() - lastSend)
    if (!now && wait > 0) { flushT = setTimeout(() => flush(false), wait); if (flushT.unref) flushT.unref(); return }
    const nonce = crypto.randomUUID(); waiting.set(nonce, 1); if (waiting.size > 50) waiting.delete(waiting.keys().next().value)
    const args = { pid: process.pid }; if (want) args.activity = want
    sock.write(frame(OP.FRAME, { cmd: 'SET_ACTIVITY', args, nonce })); sent = want; lastSend = Date.now()
  }
  function set(a) { want = a; if (cfg.enabled) flush(false) }

  return {
    // Einstellungen übernehmen. Bei Änderung wird neu verbunden.
    configure(c) {
      const next = { enabled: !!c.enabled, appId: String(c.appId || '').trim() }
      const changed = next.enabled !== cfg.enabled || next.appId !== cfg.appId
      cfg = next
      if (!cfg.enabled) { reset(); if (ready && sock) { want = null; flush(true) } disconnect(); retryMs = 5000; return setStatus('aus') }
      if (!APP_ID.test(cfg.appId)) { reset(); disconnect(); return setStatus('id-fehlt') }
      if (changed) { reset(); disconnect(); retryMs = 5000; connect() }
    },
    // Wiedergabestand vom Player. cover: bereits aufgelöste öffentliche Bild-Adresse oder ''.
    update({ track, playing, pos, dur, cover }) {
      clearTimeout(pauseT); pauseT = null
      if (!track) return set(null)
      if (!playing) {
        const a = buildActivity(track, false, pos, dur, cover)
        set(a); pauseT = setTimeout(() => set(null), PAUSE_CLEAR); if (pauseT.unref) pauseT.unref(); return
      }
      set(buildActivity(track, true, pos, dur, cover))
    },
    clear() { want = null; clearTimeout(pauseT); if (ready && sock) flush(true) },
    status: () => ({ status, error: err, connected: ready }),
    close() { closed = true; reset(); if (ready && sock) { try { sock.write(frame(OP.FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid }, nonce: crypto.randomUUID() })) } catch { /* weg */ } } disconnect(); setStatus('aus') },
  }
}

module.exports = { create, buildActivity, fit, publicImage, sized, candidates, frame, OP, APP_ID }

'use strict'
// Diagnose für Fehlermeldungen: sammelt Version, System, Werkzeuge, Plugins und die letzten Protokollzeilen, ohne Titel, Adressen oder Schlüssel.
// Kein Electron-Zugriff, damit sich alles ohne laufende App testen lässt.
const os = require('os')
const fs = require('fs')
const { execFile } = require('child_process')

const MAX_LINES = 80, MAX_LEN = 240
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const safe = f => { try { return f() } catch { return '' } }

// Entfernt alles, was nicht in einen öffentlichen Fehlerbericht gehört. Reihenfolge ist wichtig:
// erst Adressen und Zugangsdaten, dann Pfade, dann Konten und Rechnernamen.
function redact(text, ctx = {}) {
  let s = String(text == null ? '' : text).slice(0, 4000)
  const user = ctx.user !== undefined ? ctx.user : safe(() => os.userInfo().username)
  const host = ctx.host !== undefined ? ctx.host : safe(() => os.hostname())
  s = s.replace(/\b[a-z][a-z0-9+.-]{1,12}:\/\/[^\s"'<>)\]]+/gi, '<url>')                                            // http://…, tw://…, file://…
  s = s.replace(/\bbearer\s+[\w.~+/=-]{8,}/gi, 'bearer <geheim>')
  s = s.replace(/\b(token|authorization|apikey|api_key|password|passwd|secret|pw)\s*[=:]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1=<geheim>')
  s = s.replace(/([?&;])(api[_-]?key|token|access_token|key|sig|signature|password|passwd|pw|secret|auth)=[^\s&"']*/gi, '$1$2=<geheim>')
  s = s.replace(/\[(?:youtube|youtube:\w+|ytmusic|soundcloud|generic)\]\s*([A-Za-z0-9_-]{6,16})\b/gi, (m, id) => m.replace(id, '<id>'))
  s = s.replace(/([?&](?:v|list|id|vid|videoId)=)[A-Za-z0-9_-]{6,}/gi, '$1<id>').replace(/\b(yt|jf|plug):[A-Za-z0-9_:.-]{6,}/g, '$1:<id>')
  s = s.replace(/\b[A-Za-z0-9_-]{32,}\b/g, '<id>')                                                                 // Schlüssel und Kennungen
  s = s.replace(/\S*?app\.asar(?:\.unpacked)?\/(\S+)/g, '$1')                                                         // Programmdateien behalten ihren kurzen Namen (main/index.js:12:3)
  s = s.replace(/(^|[\s"'(=])~\/\S+/g, '$1<pfad>')
  s = s.replace(/(^|[\s"'(=])\/(?:[^\s"'()/:]+\/)+[^\s"'():]*/g, '$1<pfad>')                                         // Pfade mit mindestens zwei Teilen
  s = s.replace(/[\w.+-]+@[\w.-]+/g, '<konto>')
  // Rechnernamen: mindestens zwei Teile mit Buchstaben, Endung nur aus Buchstaben. Dateien (.js, .py, .opus, …) und Versionen bleiben lesbar.
  s = s.replace(/\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?!(?:js|ts|tsx|jsx|py|json|md|txt|css|html|svg|png|jpg|opus|ogg|mp3|flac|m4a|wav|db|env|log|asar|node|so|bin|pak|yml|yaml|toml|sh|exe|dll|dylib|pem|key|crt)\b)[a-z]{2,24}\b(?::\d{2,5})?/gi, m => (/^\d+(?:\.\d+)*$/.test(m) || !/[a-z]/i.test(m.split('.')[0]) ? m : '<host>'))
  s = s.replace(/\b(localhost|<host>|<ip>):\d{2,5}\b/gi, '$1').replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{2,5})?\b/g, '<ip>')
  s = s.replace(/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, '<ip>')
  if (user && user.length >= 3) s = s.replace(new RegExp('\\b' + esc(user) + '\\b', 'g'), '<user>')
  if (host && host.length >= 3) s = s.replace(new RegExp('\\b' + esc(host) + '\\b', 'g'), '<host>')
  return s.replace(/\s+/g, ' ').trim().slice(0, MAX_LEN)
}

// Fehlertext mit der Ursache dahinter: bei "fetch failed" steht der eigentliche Grund (ENOTFOUND, ECONNREFUSED, Zeitüberschreitung, Zertifikat …) erst in e.cause.
function why(e, max = 200) {
  if (e == null) return ''
  const parts = []; let x = e, depth = 0
  while (x && depth++ < 3) { const t = typeof x === 'string' ? x : [x.code, x.message].filter(Boolean).join(': '); if (t && !parts.includes(t)) parts.push(t); x = x.cause }
  return parts.join(' – ').slice(0, max)
}
// Ring aus den letzten Protokollzeilen. hook() leitet console.log/warn/error weiter, ohne ihre Ausgabe zu verändern.
function createLog(max = 200) {
  const lines = []; let busy = false
  const fmt = a => (typeof a === 'string' ? a : a instanceof Error ? (a.stack || a.message) : safe(() => JSON.stringify(a)) || String(a))
  const push = (level, text) => { lines.push({ t: Date.now(), level, text: String(text).slice(0, 2000) }); if (lines.length > max) lines.shift() }
  return {
    push, lines: () => lines.slice(),
    hook(con) {
      for (const k of ['log', 'info', 'warn', 'error']) {
        const orig = con[k] ? con[k].bind(con) : () => {}
        con[k] = (...a) => { if (!busy) { busy = true; try { push(k === 'log' || k === 'info' ? 'info' : k, a.map(fmt).join(' ')) } catch { /* nie stören */ } busy = false } return orig(...a) }
      }
    },
  }
}

// Programm kurz befragen. Antwortet nie mit einem Fehler, nur mit { ok, text }.
function probe(cmd, args = [], ms = 4000) {
  return new Promise(res => {
    try {
      execFile(cmd, args, { timeout: ms, maxBuffer: 64 * 1024, windowsHide: true }, (e, so, se) => {
        const first = String(so || se || '').split('\n').map(x => x.trim()).find(Boolean) || ''
        res(e && !first ? { ok: false, text: '' } : { ok: !e, text: first.slice(0, 100) })
      })
    } catch { res({ ok: false, text: '' }) }
  })
}
const distro = () => safe(() => { const m = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(fs.readFileSync('/etc/os-release', 'utf8')); return m ? m[1] : '' })

const clock = t => new Date(t).toLocaleTimeString('de-DE')
function buildReport(p, ctx = {}) {
  const tool = (n, r) => `  ${n}: ${r && r.ok && r.text ? r.text : 'nicht gefunden'}`
  const L = []
  L.push('Tonwerk-Diagnose')
  L.push(`Version: ${p.version} (${p.install})`)
  L.push(`Electron ${p.electron} · Chromium ${p.chrome} · Node ${p.node}`)
  L.push(`System: ${p.distro || p.platform} · Kernel ${p.release} · ${p.arch} · ${p.cpus} Kerne · ${p.memGb} GB`)
  L.push(`Sitzung: ${p.session || '?'} · ${p.desktop || '?'} · Sprache ${p.locale || '?'}`)
  L.push(`Jellyfin: ${p.jellyfin ? 'eingerichtet' : 'nicht eingerichtet'} · ${p.tracks} Titel in der Bibliothek`)
  L.push(`Speicherziel: ${p.sync || 'keins'}`)
  L.push(`Discord-Status: ${p.discord.enabled ? 'an' : 'aus'} · ${p.discord.connected ? 'verbunden mit ' + (p.discord.target || 'Discord') : p.discord.status}${p.discord.error ? ' (' + redact(p.discord.error, ctx) + ')' : ''}`)
  L.push('Werkzeuge:')
  L.push(tool('yt-dlp', p.tools.ytdlp), tool('ffmpeg', p.tools.ffmpeg), tool('python3', p.tools.python), tool('Python-Pakete', p.tools.pylibs))
  L.push('Plugins:')
  if (!p.plugins.length) L.push('  keine')
  for (const x of p.plugins) L.push(`  ${x.id} ${x.version} · ${x.error ? 'Manifest fehlerhaft' : x.enabled ? (x.running ? 'an, läuft' : 'an') : 'aus'} · ${x.permissions.join(', ') || 'keine Berechtigungen'}`)
  const lines = (p.log || []).slice(-MAX_LINES)
  L.push(`Protokoll (letzte ${lines.length} Zeilen, bereinigt):`)
  if (!lines.length) L.push('  leer')
  for (const x of lines) L.push(`  ${clock(x.t)} ${x.level} ${redact(x.text, ctx)}`)
  return L.join('\n')
}

module.exports = { why, redact, createLog, probe, buildReport, distro, MAX_LINES, MAX_LEN }

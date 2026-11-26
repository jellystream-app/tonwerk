// Download-Pipeline: yt-dlp (nur Audio) -> /tmp -> Opus + Tags/Cover (mutagen) -> Upload auf den Jellyfin-Server -> Scan -> Prüfung.
// Status: wartet, lädt, konvertiert, hochgeladen, in Jellyfin | Fehler (Upload fehlgeschlagen, Retry) | Dublette. KEIN lokaler Fallback: Downloads gehen nur in die Jellyfin-Bibliothek.
const { spawn, execFile } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const cfg = require('./config')
const store = require('./store')
const jf = require('./jellyfin')
const upload = require('./upload')

const safe = s => (s || 'Unbekannt').normalize('NFC').replace(/[\x00-\x1f]/g, '').replace(/[\/\\:*?"<>|]/g, '_').replace(/\s+/g, ' ').replace(/^\.+/, '').replace(/[. ]+$/, '').trim().slice(0, 100) || 'Unbekannt'
const norm = s => (s || '').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-z0-9äöüß]+/g, ' ').trim()

const queue = []
let running = 0
const maxParallel = () => Math.min(4, Math.max(1, Number(store.kv('dlParallel', 2)) || 2))
let emit = () => {}
const state = new Map() // tid -> {status, pct, error, path, where}

// UI-Vokabular (status): wartet | läuft | fertig | Fehler | Dublette. Feinphase: phase/label (wartet, lädt, konvertiert, hochgeladen, in Jellyfin, lokal)
const COARSE = { 'wartet': 'wartet', 'lädt': 'läuft', 'konvertiert': 'läuft', 'hochgeladen': 'läuft', 'in Jellyfin': 'fertig' }
function setState(tid, s) {
  if (s.status && COARSE[s.status]) { s = { ...s, phase: s.status, label: s.label || s.status, status: COARSE[s.status] } }
  state.set(tid, { ...(state.get(tid) || {}), ...s }); emit(tid, state.get(tid))
}

function isDuplicate(t, libTracks) {
  const k = norm(t.title) + '|' + norm(t.albumArtist || (t.artist || '').split(',')[0])
  if ((libTracks || []).some(x => norm(x.title) + '|' + norm(x.albumArtist || (x.artist || '').split(',')[0]) === k)) return 'Bibliothek'
  if (store.downloads().some(d => norm(d.title) + '|' + norm(d.artist.split(',')[0]) === k)) return 'Download'
  return ''
}

// relativer Zielpfad: Künstler/Album/NN - Titel.opus
function target(t) {
  const n = t.track ? String(t.track).padStart(2, '0') + ' - ' : ''
  const dir = path.join(safe(t.albumArtist || (t.artist || '').split(',')[0]), safe(t.album || 'Einzeltitel'))
  return { dir, base: n + safe(t.title), rel: path.join(dir, n + safe(t.title) + '.opus') }
}

function run(cmd, args, onLine) {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    p.stdout.on('data', d => { out += d; onLine && String(d).split('\n').forEach(onLine) })
    p.stderr.on('data', d => { err += d })
    p.on('error', rej)
    p.on('close', c => c === 0 ? res(out) : rej(new Error((err.split('\n').find(l => /ERROR/.test(l)) || err.trim().split('\n').pop() || cmd + ' Fehler').slice(0, 200))))
  })
}

async function fetchAndConvert(t, tmp) {
  const args = ['-f', 'bestaudio', '-x', '--audio-format', 'opus', '--audio-quality', '0', '--write-thumbnail', '--convert-thumbnails', 'jpg',
    '--no-playlist', '--newline', '--no-warnings', '-o', path.join(tmp, 'a.%(ext)s'), `https://music.youtube.com/watch?v=${t.rawId}`]
  let conv = false
  await run(cfg.YTDLP, args, l => {
    const m = l.match(/\[download\]\s+([\d.]+)%/)
    if (m) setState(t.id, { status: 'lädt', pct: Math.min(80, Number(m[1]) * 0.8) })
    if (/ExtractAudio|Destination:.*\.opus/.test(l) && !conv) { conv = true; setState(t.id, { status: 'konvertiert', pct: 85 }) }
  })
  const opus = path.join(tmp, 'a.opus')
  if (!fs.existsSync(opus)) throw new Error('keine Opus-Datei entstanden')
  const jpg = fs.readdirSync(tmp).find(f => /\.(jpg|jpeg)$/i.test(f))
  const meta = { ARTIST: t.artist, ALBUMARTIST: t.albumArtist || (t.artist || '').split(',')[0], ALBUM: t.album, TITLE: t.title, TRACKNUMBER: t.track || '', DATE: t.year || '' }
  fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify(meta))
  await run('python3', [path.join(__dirname, 'tag_opus.py').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep), opus, path.join(tmp, 'meta.json'), ...(jpg ? [path.join(tmp, jpg)] : [])])
  return opus
}

async function verifyInJellyfin(t) {
  if (!jf.enabled()) return false
  for (let i = 0; i < 8; i++) {
    await new Promise(r => setTimeout(r, i ? 4000 : 2000))
    try {
      const r = await jf.search(t.title, 20)
      if ((r || []).some(x => norm(x.title) === norm(t.title) && norm(x.artist).includes(norm((t.artist || '').split(',')[0])))) return true
    } catch { /* weiter */ }
  }
  return false
}

// Zwischenspeicher: nur /tmp, wird nach erfolgreichem Upload gelöscht. Bei Fehlern bleibt die fertige Datei dort liegen (Retry ohne neuen Download).
const PENDING = path.join(os.tmpdir(), 'tonwerk-pending')
const pdir = tid => path.join(PENDING, tid.replace(/[^A-Za-z0-9_-]/g, '_'))
const timers = new Map()
const RETRY_MS = 45000

function fail(t, e) {
  const msg = 'Upload fehlgeschlagen: ' + String(e && e.message || e).slice(0, 140)
  setState(t.id, { status: 'Fehler', error: msg, retry: true, pct: 0, label: 'Upload fehlgeschlagen' })
  // automatischer Neuversuch, solange die App läuft; Datei bleibt in /tmp, nie "fertig"
  clearTimeout(timers.get(t.id))
  timers.set(t.id, setTimeout(() => { timers.delete(t.id); retry(t.id) }, RETRY_MS))
}

async function deliver(t, dir) {
  const opus = path.join(dir, 'a.opus')
  const { rel } = target(t)
  if (!upload.configured()) throw new Error('Upload-Weg nicht konfiguriert (TONWERK_SYNC_* in ~/.config/tonwerk/.env)')
  const r = await upload.put(opus, rel)
  setState(t.id, { status: 'hochgeladen', pct: 92, where: r.where, error: '', retry: false })
  if (jf.enabled()) await jf.scan().catch(() => {})
  const ok = await verifyInJellyfin(t)
  store.setDownload(t.id, r.detail, t.title, t.artist, t.album, t)
  setState(t.id, ok ? { status: 'in Jellyfin', pct: 100, where: r.where, path: r.detail, inJellyfin: true } : { status: 'in Jellyfin', pct: 100, where: r.where, path: r.detail, inJellyfin: false, label: 'auf dem Server (Jellyfin-Scan läuft noch)' })
  fs.rmSync(dir, { recursive: true, force: true })
}

async function work(t) {
  const dir = pdir(t.id)
  fs.mkdirSync(dir, { recursive: true })
  try {
    if (!fs.existsSync(path.join(dir, 'ready'))) {
      for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true })
      await fetchAndConvert(t, dir)
      fs.writeFileSync(path.join(dir, 'track.json'), JSON.stringify(t))
      fs.writeFileSync(path.join(dir, 'ready'), '1')
    }
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e }
  setState(t.id, { status: 'konvertiert', pct: 90 })
  try { await deliver(t, dir) } catch (e) { fail(t, e) }
}

async function pump() {
  while (running < maxParallel() && queue.length) {
    const t = queue.shift(); running++
    setState(t.id, { status: 'lädt', pct: 1, error: '', retry: false })
    work(t).then(() => { const s = state.get(t.id); if (s && s.status === 'fertig') emit(t.id, { ...s, notify: `${t.title} – ${t.artist} (in Jellyfin)` }) })
      .catch(e => setState(t.id, { status: 'Fehler', error: String(e.message || e).slice(0, 160), retry: false }))
      .finally(() => { running--; pump() })
  }
}

// erneuter Versuch (Button oder Timer): fertige Datei in /tmp wird nur erneut hochgeladen, sonst kompletter Download
function retry(tid) {
  clearTimeout(timers.get(tid)); timers.delete(tid)
  const s = state.get(tid)
  if (s && ['wartet', 'läuft'].includes(s.status)) return { ok: false, reason: 'läuft bereits' }
  let t
  try { t = JSON.parse(fs.readFileSync(path.join(pdir(tid), 'track.json'), 'utf8')) } catch { t = pendingTracks.get(tid) }
  if (!t) return { ok: false, reason: 'Titel unbekannt, bitte neu herunterladen' }
  setState(tid, { status: 'wartet', pct: 0, error: '', retry: false }); queue.push(t); pump()
  return { ok: true }
}
const pendingTracks = new Map()

// Beim Start: liegengebliebene Uploads aus /tmp wieder aufnehmen
function resumePending() {
  try {
    for (const d of fs.readdirSync(PENDING)) {
      try {
        const t = JSON.parse(fs.readFileSync(path.join(PENDING, d, 'track.json'), 'utf8'))
        if (!fs.existsSync(path.join(PENDING, d, 'ready'))) continue
        setState(t.id, { status: 'Fehler', error: 'Upload fehlgeschlagen: noch nicht hochgeladen (App wurde beendet)', retry: true, label: 'Upload fehlgeschlagen' })
        timers.set(t.id, setTimeout(() => { timers.delete(t.id); retry(t.id) }, 5000))
      } catch { /* ignorieren */ }
    }
  } catch { /* kein Ordner */ }
}

async function enqueue(t, libTracks) {
  const s = state.get(t.id)
  if (s && ['wartet', 'läuft'].includes(s.status)) return { ok: false, reason: 'läuft bereits' }
  const dup = isDuplicate(t, libTracks)
  if (dup) { setState(t.id, { status: 'Dublette', dup }); return { ok: false, reason: 'Dublette (' + dup + ')' } }
  clearTimeout(timers.get(t.id)); timers.delete(t.id)
  setState(t.id, { status: 'wartet', pct: 0, error: '', retry: false }); queue.push(t); pump()
  return { ok: true }
}

// Album/Playlist: Liste von Tracks; liefert Zähler
async function enqueueMany(tracks, libTracks) {
  const r = { queued: 0, skipped: 0 }
  for (const t of tracks) (await enqueue(t, libTracks)).ok ? r.queued++ : r.skipped++
  return r
}

module.exports = { retry, resumePending, enqueue, enqueueMany, isDuplicate, state: () => Object.fromEntries(state), onChange: f => { emit = f }, target }

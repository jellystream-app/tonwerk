// YouTube: Suche/Radio/Album (ytmusicapi-Prozess), Streams + Likes (yt-dlp)
const { spawn, execFile } = require('child_process')
const path = require('path')
const readline = require('readline')
const cfg = require('./config')

// Zwei Hilfsprozesse: ytmusicapi (Suche etc., sequenziell) und der Stream-Resolver (parallel, getrennt, damit Suche nie auf Streams wartet)
function mkProc(script, timeoutMs) {
  let proc = null, seq = 0; const waiting = new Map()
  const start = () => {
    proc = spawn('python3', [path.join(__dirname, script).replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep)], { stdio: ['pipe', 'pipe', 'inherit'] })
    readline.createInterface({ input: proc.stdout }).on('line', l => {
      let m; try { m = JSON.parse(l) } catch { return }
      const w = waiting.get(m.id); if (!w) return
      waiting.delete(m.id)
      m.err ? w.rej(new Error(m.err)) : w.res(m.ok)
    })
    proc.on('exit', () => { proc = null; for (const w of waiting.values()) w.rej(new Error('YouTube-Prozess beendet')); waiting.clear() })
  }
  return (cmd, ...args) => {
    if (!proc) start()
    const id = ++seq
    return new Promise((res, rej) => {
      waiting.set(id, { res, rej })
      proc.stdin.write(JSON.stringify(script === 'yt_stream.py' ? { id, vid: cmd } : { id, cmd, args }) + '\n')
      setTimeout(() => { if (waiting.delete(id)) rej(new Error('YouTube-Timeout')) }, timeoutMs)
    })
  }
}
const call = mkProc('yt_helper.py', 25000)
const resolveStream = mkProc('yt_stream.py', 30000)

const search = q => call('search', q)
const radio = vid => call('radio', vid)
const album = bid => call('album', bid)
const artistImg = n => call('artist_img', n)
const artistYt = (n, known) => call('artist_yt', n, known)
const views = ids => call('views', ids)

const urlCache = new Map(), inflight = new Map()
function run(args, timeout = 40000) {
  return new Promise((res, rej) => execFile(cfg.YTDLP, args, { timeout, maxBuffer: 64 * 1024 * 1024 }, (e, so, se) => e ? rej(new Error((se || e.message).split('\n').filter(l => /ERROR/.test(l)).join(' ').slice(0, 300) || e.message)) : res(so)))
}

// Direkt-URL des besten Audiostreams: Cache -> laufender Resolver (~1 s) -> Notfall: yt-dlp-Prozess. Parallele Anfragen für dieselbe ID teilen sich eine Auflösung.
function streamUrl(vid) {
  const c = urlCache.get(vid)
  if (c && c.exp > Date.now()) return Promise.resolve(c.url)
  if (inflight.has(vid)) return inflight.get(vid)
  const p = (async () => {
    let r
    try { r = await resolveStream(vid) } catch {
      const out = await run(['-f', 'bestaudio', '-g', '--no-playlist', '--no-warnings', `https://music.youtube.com/watch?v=${vid}`])
      const url = out.trim().split('\n')[0]; const m = url.match(/expire=(\d+)/)
      r = { url, exp: m ? Number(m[1]) * 1000 : Date.now() + 3600000 }
    }
    urlCache.set(vid, { url: r.url, exp: (r.exp || Date.now() + 3600000) - 120000 })
    return r.url
  })().finally(() => inflight.delete(vid))
  inflight.set(vid, p)
  return p
}
const prefetch = ids => { for (const id of ids) streamUrl(id).catch(() => {}) }
// Resolver aufwärmen (erster Aufruf braucht sonst ~4 s für den Player-Code); bekannte ID, es wird nichts abgespielt
const warm = () => streamUrl('dQw4w9WgXcQ').catch(() => {})

// Likes-Bibliothek des eigenen Kontos (Browser-Cookies über TONWERK_YT_COOKIES, werden nie ausgegeben)
async function likes(limit = 300) {
  if (!cfg.YT_COOKIES) return []
  const out = await run(['--cookies-from-browser', cfg.YT_COOKIES, '--flat-playlist', '-J', '--playlist-end', String(limit), '--no-warnings', 'https://music.youtube.com/playlist?list=LM'], 90000)
  const j = JSON.parse(out)
  return (j.entries || []).map(e => ({ vid: e.id, title: e.title, artist: e.channel || e.uploader || '' }))
}

module.exports = { prefetch, warm, artistYt, views, artistImg, search, radio, album, streamUrl, likes, run }

// Austauschbare Upload-Backends. Rückgabe: {ok, where:'server'|'lokal', detail}
// TONWERK_SYNC_BACKEND: local (Ordner TONWERK_MUSIC_DIR), dir (Ordner/Mount TONWERK_SYNC_DIR), ssh (beliebiger Server per SSH-Schlüssel; 'pct' ist ein alter Name dafür), rsync (TONWERK_SYNC_TARGET), '' = aus
const { spawn, execFile } = require('child_process')
const fs = require('fs')
const path = require('path')
const cfg = require('./config')

const HOST_OK = /^(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9][A-Za-z0-9.-]*$/   // user@host oder host, nie mit '-' am Anfang (sonst wäre es eine ssh-Option)
const isSsh = b => b === 'ssh' || b === 'pct'
const q = s => "'" + String(s).replace(/'/g, `'\\''`) + "'"
const posix = (...p) => p.join('/').replace(/\/+/g, '/')

function ssh(cmd, stdinFile) {
  return new Promise((res, rej) => {
    const a = ['-i', cfg.SYNC_KEY, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=8', cfg.SYNC_HOST, cmd]
    const p = spawn('ssh', a, { env: { ...process.env, LC_ALL: 'C' }, stdio: [stdinFile ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    p.stdout.on('data', d => { out += d }); p.stderr.on('data', d => { err += d })
    if (stdinFile) fs.createReadStream(stdinFile).on('error', rej).pipe(p.stdin)
    const to = setTimeout(() => p.kill(), 300000)
    p.on('error', rej)
    p.on('close', c => { clearTimeout(to); c === 0 ? res(out.trim()) : rej(new Error(('ssh: ' + err).split('\n').filter(l => l && !/perl|LANG|LC_|locale/i.test(l))[0] || 'ssh Fehler')) })
  })
}

const baseDir = () => (cfg.SYNC_BACKEND === 'local' ? cfg.MUSIC_DIR : cfg.SYNC_DIR)
const configured = () => !!(cfg.SYNC_BACKEND && (!isSsh(cfg.SYNC_BACKEND) || (HOST_OK.test(cfg.SYNC_HOST) && cfg.SYNC_KEY)) && (cfg.SYNC_BACKEND !== 'dir' || cfg.SYNC_DIR) && (cfg.SYNC_BACKEND !== 'rsync' || cfg.SYNC_TARGET))

// rel = 'Künstler/Album/01 - Titel.opus' relativ zur Musikbasis; extra = [{rel, file}] (z. B. cover.jpg)
async function put(file, rel, opts = {}) {
  const b = cfg.SYNC_BACKEND
  if (opts.dry) return { ok: true, where: 'dry', detail: `${b || 'lokal'}: ${rel}` }
  const size = fs.statSync(file).size
  if (isSsh(b)) {
    const dest = posix(cfg.SYNC_REMOTE_DIR, rel)
    await ssh(`mkdir -p ${q(path.posix.dirname(dest))}`)
    await ssh(`cat > ${q(dest + '.part')} && mv ${q(dest + '.part')} ${q(dest)}`, file)
    const got = await ssh(`wc -c < ${q(dest)}`)
    if (Number(got) !== size) throw new Error(`Größe stimmt nicht (${got} statt ${size})`)
    return { ok: true, where: 'server', detail: dest }
  }
  if (b === 'dir' || b === 'local') {
    const dest = path.join(baseDir(), rel)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(file, dest + '.part'); fs.renameSync(dest + '.part', dest)
    if (fs.statSync(dest).size !== size) throw new Error('Größe stimmt nicht')
    return { ok: true, where: 'server', detail: dest }
  }
  if (b === 'rsync') {
    const dir = path.dirname(file)
    await new Promise((res, rej) => execFile('rsync', ['-a', '--mkpath', file, cfg.SYNC_TARGET.replace(/\/?$/, '/') + rel], { timeout: 300000 }, e => e ? rej(e) : res()))
    return { ok: true, where: 'server', detail: rel }
  }
  throw new Error('kein Upload-Backend konfiguriert')
}

// Erreichbarkeits-Check des Upload-Wegs (Start der App): {ok, reason}
async function check() {
  if (!configured()) return { ok: false, reason: 'Upload-Weg nicht konfiguriert (TONWERK_SYNC_* fehlt in ~/.config/tonwerk/.env)' }
  try {
    const b = cfg.SYNC_BACKEND
    if (isSsh(b)) await ssh(`test -d ${q(cfg.SYNC_REMOTE_DIR)} && test -w ${q(cfg.SYNC_REMOTE_DIR)} && echo ok`)
    else if (b === 'dir' || b === 'local') { fs.mkdirSync(baseDir(), { recursive: true }); fs.accessSync(baseDir(), fs.constants.W_OK) }
    return { ok: true }
  } catch (e) { return { ok: false, reason: 'Server nicht erreichbar: ' + String(e.message).slice(0, 120) } }
}

module.exports = { check, put, configured, ssh, HOST_OK }

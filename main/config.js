// Konfiguration: .env im Datenordner (Standard ~/.config/tonwerk, überschreibbar mit TONWERK_DATA)
const fs = require('fs')
const path = require('path')
const os = require('os')

const DATA = process.env.TONWERK_DATA || path.join(os.homedir(), '.config', 'tonwerk')
// Nur die Datei im Datenordner. Eine .env im Projektordner wird nur im Entwicklungsmodus gelesen (TONWERK_DEV_ENV=1), nie aus dem installierten Programm
const FILES = [path.join(DATA, '.env'), ...(process.env.TONWERK_DEV_ENV ? [path.join(__dirname, '..', '.env')] : [])]

function which(bin) {
  for (const d of (process.env.PATH || '').split(path.delimiter)) { const f = path.join(d, bin); try { fs.accessSync(f, fs.constants.X_OK); return f } catch { /* weiter */ } }
  return ''
}

function parse(txt) {
  const out = {}
  for (const l of txt.split('\n')) {
    const m = l.match(/^([A-Z_]+)=(.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
}

function load() {
  for (const f of FILES) {
    try { return parse(fs.readFileSync(f, 'utf8')) } catch { /* nächste */ }
  }
  return {}
}

// Prozess-Umgebung hat Vorrang vor der Datei (Tests, Start-Skripte); Datei immer unter ~/.config/tonwerk, unabhängig vom --user-data-dir
const env = { ...load(), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(JELLYFIN_|TONWERK_)/.test(k))) }
const cfg = {
  ENV_FILE: FILES.find(f => fs.existsSync(f)) || '',
  JELLYFIN_URL: env.JELLYFIN_URL || '',
  JELLYFIN_TOKEN: env.JELLYFIN_TOKEN || '',
  JELLYFIN_USERID: env.JELLYFIN_USERID || '',
  MUSIC_DIR: env.TONWERK_MUSIC_DIR || path.join(os.homedir(), 'Musik', 'Tonwerk'),
  SYNC_TARGET: env.TONWERK_SYNC_TARGET || '',
  SYNC_BACKEND: env.TONWERK_SYNC_BACKEND || (env.TONWERK_SYNC_TARGET ? 'rsync' : ''),
  SYNC_HOST: env.TONWERK_SYNC_HOST || '',
  SYNC_KEY: env.TONWERK_SYNC_KEY || '',
  SYNC_REMOTE_DIR: env.TONWERK_SYNC_REMOTE_DIR || '/media/musik',
  SYNC_DIR: env.TONWERK_SYNC_DIR || '',
  JELLYFIN_LAN: env.TONWERK_JF_LAN || '',                       // optionale schnelle Adresse im Heimnetz
  YT_COOKIES: env.TONWERK_YT_COOKIES || '',                      // z. B. brave:/Pfad/zum/Profil oder firefox: nur dann werden YouTube-Likes gelesen
  YTDLP: env.TONWERK_YTDLP || which('yt-dlp') || path.join(os.homedir(), '.local/bin/yt-dlp'),
  DATA,
}

// Einstellungen dauerhaft speichern (Datei nur für den Benutzer lesbar) und sofort übernehmen
const MAP = { JELLYFIN_URL: 'JELLYFIN_URL', JELLYFIN_TOKEN: 'JELLYFIN_TOKEN', JELLYFIN_USERID: 'JELLYFIN_USERID', TONWERK_SYNC_BACKEND: 'SYNC_BACKEND', TONWERK_SYNC_DIR: 'SYNC_DIR', TONWERK_SYNC_HOST: 'SYNC_HOST', TONWERK_SYNC_KEY: 'SYNC_KEY', TONWERK_SYNC_REMOTE_DIR: 'SYNC_REMOTE_DIR', TONWERK_MUSIC_DIR: 'MUSIC_DIR', TONWERK_JF_LAN: 'JELLYFIN_LAN' }
cfg.save = updates => {
  const file = path.join(DATA, '.env')
  let cur = {}; try { cur = parse(fs.readFileSync(file, 'utf8')) } catch { /* neu */ }
  for (const [k, v] of Object.entries(updates)) { if (!(k in MAP)) throw new Error('Unbekannte Einstellung: ' + k); cur[k] = String(v ?? '').replace(/[\r\n]/g, ''); cfg[MAP[k]] = cur[k] }
  fs.mkdirSync(DATA, { recursive: true })
  fs.writeFileSync(file, Object.entries(cur).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 })
  cfg.ENV_FILE = file
}
module.exports = cfg

'use strict'
// Autoupdate über electron-updater (GitHub-Releases von jellystream-app/tonwerk). Nur im gepackten AppImage aktiv.
// Der Updater wird von außen übergeben, damit die Zustandslogik ohne Netz und ohne Electron testbar ist.
const REPO = { provider: 'github', owner: 'jellystream-app', repo: 'tonwerk' }
const FIRST_CHECK_MS = 10 * 1000
const EVERY_MS = 4 * 3600 * 1000

// Kurze, bereinigte Fehlermeldung: kein Netz ist kein Fehler, sondern ein stiller Hinweis
function explain(e) {
  const m = String((e && (e.code || e.message)) || e || '')
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|net::ERR_|getaddrinfo|socket hang up/i.test(m)) return { offline: true, text: 'Keine Verbindung zu GitHub' }
  if (/EACCES|EPERM|EROFS/i.test(m)) return { offline: false, text: 'Keine Schreibrechte auf die AppImage-Datei' }
  if (/404|No published versions|Cannot find latest|latest-linux\.yml/i.test(m)) return { offline: false, text: 'Noch keine Veröffentlichung mit Update-Datei gefunden' }
  if (/403|429|rate limit/i.test(m)) return { offline: true, text: 'GitHub begrenzt gerade die Anfragen' }
  return { offline: false, text: m.replace(/\s+/g, ' ').replace(/\/[^\s:]+/g, '<pfad>').slice(0, 160) || 'Unbekannter Fehler' }
}

function create({ updater, version, packaged, appimage, send = () => {}, enabled = () => true, log = () => {} }) {
  const active = !!(packaged && appimage)
  let st = { state: active ? 'idle' : 'disabled', current: version, latest: '', percent: 0, error: '', note: active ? '' : 'Autoupdate läuft nur in der installierten AppImage-Version' }
  let timer = null, first = null, busy = false

  const set = patch => { st = { ...st, ...patch }; try { send(st) } catch { /* Fenster weg */ } return st }

  if (active && updater) {
    updater.autoDownload = true          // Download im Hintergrund
    updater.autoInstallOnAppQuit = false // installiert wird nur auf Knopfdruck
    updater.allowPrerelease = false
    updater.allowDowngrade = false
    updater.logger = { info: m => log(String(m)), warn: m => log(String(m)), error: m => log(String(m && m.message || m).split('\n')[0]), debug: () => {} }
    try { updater.setFeedURL(REPO) } catch (e) { log('Feed: ' + e.message) }
    updater.on('checking-for-update', () => set({ state: 'checking', error: '', note: '' }))
    updater.on('update-available', i => set({ state: 'downloading', latest: String(i && i.version || ''), percent: 0 }))
    updater.on('update-not-available', i => set({ state: 'current', latest: String(i && i.version || version), percent: 0 }))
    updater.on('download-progress', p => set({ state: 'downloading', percent: Math.max(0, Math.min(100, Math.round(p && p.percent || 0))) }))
    updater.on('update-downloaded', i => set({ state: 'ready', latest: String(i && i.version || st.latest), percent: 100 }))
    updater.on('error', e => { const x = explain(e); log('Updater: ' + (e && e.message)); set({ state: x.offline ? 'offline' : 'error', error: x.text }) })
  }

  async function check(force) {
    if (!active || !updater) return st
    if (busy || st.state === 'downloading' || st.state === 'ready') return st
    if (!force && !enabled()) return st
    busy = true
    try { await updater.checkForUpdates() } catch (e) { const x = explain(e); set({ state: x.offline ? 'offline' : 'error', error: x.text }) } finally { busy = false }
    return st
  }

  function install() {
    if (!active || !updater || st.state !== 'ready') return false
    try { updater.quitAndInstall(false, true); return true } catch (e) { set({ state: 'error', error: explain(e).text }); return false }
  }

  function start() {
    if (!active) return
    first = setTimeout(() => { check(false); timer = setInterval(() => check(false), EVERY_MS); if (timer.unref) timer.unref() }, FIRST_CHECK_MS)
    if (first.unref) first.unref()
  }
  function stop() { clearTimeout(first); clearInterval(timer) }

  return { check, install, start, stop, state: () => st, active }
}

module.exports = { create, explain, REPO, EVERY_MS, FIRST_CHECK_MS }

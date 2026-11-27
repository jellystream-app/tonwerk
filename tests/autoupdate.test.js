// Tests für die Autoupdate-Zustandslogik (ohne Netz, mit Attrappe als Updater)
const test = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const au = require('../main/autoupdate')

function fake() {
  const u = new EventEmitter()
  u.calls = 0; u.feed = null
  u.setFeedURL = f => { u.feed = f }
  u.checkForUpdates = async () => { u.calls++; if (u.fail) throw u.fail; u.emit('checking-for-update'); return {} }
  u.quitAndInstall = (...a) => { u.quit = a }
  return u
}
const mk = (u, o = {}) => { const sent = []; const c = au.create({ updater: u, version: '0.1.0', packaged: true, appimage: true, send: s => sent.push(s.state), ...o }); return { c, sent } }

test('Entwicklung/ohne AppImage: deaktiviert mit Hinweis, kein Fehler, kein Check', async () => {
  const u = fake()
  const { c } = mk(u, { packaged: false })
  assert.equal(c.state().state, 'disabled')
  assert.ok(c.state().note.length > 5)
  await c.check(true)
  assert.equal(u.calls, 0)
  assert.equal(c.install(), false)
})
test('Feed zeigt auf jellystream-app/tonwerk, Installation nur auf Knopfdruck', () => {
  const u = fake(); mk(u)
  assert.deepEqual(u.feed, { provider: 'github', owner: 'jellystream-app', repo: 'tonwerk' })
  assert.equal(u.autoDownload, true)
  assert.equal(u.autoInstallOnAppQuit, false)
  assert.equal(u.allowPrerelease, false)
})
test('Ablauf: prüfen, laden, bereit, installieren', async () => {
  const u = fake(); const { c, sent } = mk(u)
  await c.check(true)
  u.emit('update-available', { version: '0.2.0' })
  u.emit('download-progress', { percent: 42.4 })
  assert.equal(c.state().percent, 42)
  assert.equal(c.install(), false) // noch nicht fertig
  u.emit('update-downloaded', { version: '0.2.0' })
  assert.equal(c.state().state, 'ready')
  assert.equal(c.state().latest, '0.2.0')
  assert.equal(c.install(), true)
  assert.deepEqual(u.quit, [false, true])
  assert.deepEqual(sent.slice(0, 2), ['checking', 'downloading'])
})
test('aktuell: update-not-available', async () => {
  const u = fake(); const { c } = mk(u)
  await c.check(true); u.emit('update-not-available', { version: '0.1.0' })
  assert.equal(c.state().state, 'current')
})
test('kein Netz: stiller Zustand offline, kein Wurf', async () => {
  const u = fake(); const { c } = mk(u)
  u.fail = new Error('getaddrinfo ENOTFOUND github.com')
  await c.check(true)
  assert.equal(c.state().state, 'offline')
  assert.match(c.state().error, /Keine Verbindung/)
  u.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'))
  assert.equal(c.state().state, 'offline')
})
test('Fehler ohne Pfade und ohne Absturz', () => {
  const u = fake(); const { c } = mk(u)
  u.emit('error', new Error('Kaputt in /home/jasons/geheim/x.yml'))
  assert.equal(c.state().state, 'error')
  assert.ok(!c.state().error.includes('jasons'))
  assert.equal(au.explain(new Error('EACCES: permission denied')).text, 'Keine Schreibrechte auf die AppImage-Datei')
})
test('Schalter aus: automatische Prüfung unterbleibt, manuelle läuft', async () => {
  const u = fake(); const { c } = mk(u, { enabled: () => false })
  await c.check(false); assert.equal(u.calls, 0)
  await c.check(true); assert.equal(u.calls, 1)
})
test('keine zwei Prüfungen gleichzeitig', async () => {
  const u = fake(); const { c } = mk(u)
  await Promise.all([c.check(true), c.check(true)])
  assert.equal(u.calls, 1)
})
test('noch kein Release: sauberer Hinweis statt Fehlertext', () => {
  assert.match(au.explain(new Error('No published versions on GitHub')).text, /Noch keine Veröffentlichung/)
})

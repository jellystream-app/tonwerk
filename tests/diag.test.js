// Tests für Diagnose-Bereinigung und Update-Prüfung: node --test "tests/*.test.js"
const test = require('node:test')
const assert = require('node:assert')
const X = require('../main/diag')
const U = require('../main/updates')

const ctx = { user: 'jasons', host: 'meinrechner' }
const R = s => X.redact(s, ctx)

test('Bereinigung: Adressen, Schlüssel und Zugangsdaten verschwinden', () => {
  const secrets = [
    'http://192.168.1.10:8096/Audio/abc/stream?api_key=GEHEIMER-SCHLUESSEL-123', 'https://jellyfin.example.org/Items/x/Images/Primary?api_key=GEHEIM', 'tw://img/url:https%3A%2F%2Fx.y%2Fz',
    'Authorization: MediaBrowser Token="abcdef0123456789abcdef0123456789"', 'Authorization=Bearer abcdefghijklmnop12345', 'bearer abcdefghijklmnopqrstuv',
    'password=hunter2', 'pw: "mein passwort"', "secret='abc def'", 'token=abc123', 'GET /x?token=AbC123&x=1', 'url?access_token=zzz&sig=yyy',
    'schluessel 0123456789abcdef0123456789abcdef', 'id AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
  ]
  for (const s of secrets) {
    const out = R(s)
    for (const bad of ['GEHEIM', 'abcdef0123456789', 'hunter2', 'mein passwort', 'abc def', 'abc123', 'AbC123', 'zzz', 'yyy', 'abcdefghijklmnop', '192.168', 'jellyfin.example.org', 'AbCdEfGhIjKlMn', 'api_key=G']) assert.ok(!out.includes(bad), `„${bad}“ steht noch in: ${out}   (aus: ${s})`)
  }
})

test('Bereinigung: Pfade, Benutzer, Rechnername, Konten und IP-Adressen', () => {
  const out = R('Fehler in /home/jasons/Musik/Tonwerk/Band - Lied.opus und ~/.config/tonwerk/.env, Rechner meinrechner, Konto jason@example.org, 10.0.0.5 und fe80:0:0:0:1:2:3:4')
  for (const bad of ['/home', 'jasons', 'Musik', 'Band - Lied', '.config', 'meinrechner', 'jason@', 'example.org', '10.0.0.5', 'fe80']) assert.ok(!out.includes(bad), `„${bad}“ steht noch in: ${out}`)
  assert.ok(out.includes('<pfad>') && out.includes('<konto>') && out.includes('<ip>'))
})

test('Bereinigung: Programmdateien behalten ihre Stelle, damit Fehler auffindbar bleiben', () => {
  const out = R('Error: x\n at f (/tmp/appimage_extracted_ab12/resources/app.asar/main/index.js:12:3)')
  assert.match(out, /main\/index\.js:12:3/); assert.ok(!out.includes('appimage_extracted'))
  assert.match(R('at /opt/Tonwerk/resources/app.asar.unpacked/main/yt_helper.py:4'), /main\/yt_helper\.py:4/)
})

test('Bereinigung: harmlose Wörter, Zahlen und Versionen bleiben lesbar', () => {
  const s = 'YouTube-Timeout nach 25000 ms, Version 1.2.3, Status verbunden, ETIMEDOUT, HTTP 502'
  assert.strictEqual(R(s), s)
})

test('Bereinigung: Länge ist begrenzt, kaputte Eingaben werfen nichts', () => {
  assert.ok(R('x '.repeat(5000)).length <= X.MAX_LEN)
  for (const v of [null, undefined, 0, {}, [], NaN, 'a\u0000b', '😀'.repeat(300)]) assert.doesNotThrow(() => R(v))
  assert.strictEqual(R(''), '')
})

test('Bereinigung: auch der Benutzername als Teil von Wörtern bleibt, nur ganze Wörter werden ersetzt', () => {
  assert.strictEqual(X.redact('Hallo jasons und jasonsohn', { user: 'jasons', host: '' }), 'Hallo <user> und jasonsohn')
  assert.strictEqual(X.redact('ab abc', { user: 'ab', host: '' }), 'ab abc', 'zu kurze Namen werden nicht ersetzt')
})

test('Protokoll: Ring hält die letzten Zeilen, console bleibt unverändert nutzbar', () => {
  const log = X.createLog(5); const out = []
  const fake = { log: (...a) => out.push(['log', ...a]), info: () => {}, warn: () => {}, error: (...a) => out.push(['error', ...a]) }
  log.hook(fake); for (let i = 0; i < 9; i++) fake.log('zeile', i); fake.error(new Error('kaputt'))
  const l = log.lines(); assert.strictEqual(l.length, 5); assert.strictEqual(l[l.length - 1].level, 'error'); assert.match(l[l.length - 1].text, /kaputt/)
  assert.strictEqual(out.length, 10, 'Ausgabe der Konsole bleibt vollständig'); assert.strictEqual(l[0].text, 'zeile 5')
  assert.doesNotThrow(() => fake.log({ a: 1 }, null, undefined, 5))
})
test('Protokoll: kein Endlosschleifen-Risiko, wenn das Mitschreiben selbst ausgibt', () => {
  const log = X.createLog(5); const fake = { log: () => {}, info: () => {}, warn: () => {}, error: () => {} }; log.hook(fake)
  const orig = log.push; assert.doesNotThrow(() => { for (let i = 0; i < 3; i++) fake.error('x') }); assert.strictEqual(log.lines().length, 3); void orig
})

test('Bericht: enthält alle Abschnitte und nichts Geheimes', () => {
  const p = { version: '1.0.0', install: 'AppImage', electron: '45', chrome: '140', node: '22', distro: 'Debian GNU/Linux 13', platform: 'linux', release: '6.12', arch: 'x64', cpus: 8, memGb: 16, session: 'wayland', desktop: 'KDE', locale: 'de-DE',
    jellyfin: true, tracks: 1900, sync: 'ssh', discord: { enabled: true, connected: false, status: 'fehler', error: 'Verbindung zu /run/user/1000/discord-ipc-0 fehlgeschlagen für jasons', target: '' },
    tools: { ytdlp: { ok: true, text: '2026.11.23' }, ffmpeg: { ok: false, text: '' }, python: { ok: true, text: 'Python 3.13.5' }, pylibs: { ok: true, text: 'ytmusicapi ok, mutagen ok' } },
    plugins: [{ id: 'wrapped', version: '1.1.0', enabled: true, running: true, permissions: ['library', 'history'], error: '' }, { id: 'kaputt', version: '', enabled: false, running: false, permissions: [], error: 'x' }],
    log: [{ t: 1, level: 'error', text: 'Jellyfin 401 http://192.168.1.10:8096/Items?api_key=GEHEIM bei /home/jasons/x' }] }
  const rep = X.buildReport(p, ctx)
  for (const must of ['Tonwerk-Diagnose', 'Version: 1.0.0', 'Debian GNU/Linux 13', 'yt-dlp: 2026.11.23', 'ffmpeg: nicht gefunden', 'wrapped 1.1.0', 'Manifest fehlerhaft', 'Protokoll (letzte 1 Zeilen']) assert.ok(rep.includes(must), must)
  for (const bad of ['GEHEIM', '192.168', 'jasons', '/home', '/run/user']) assert.ok(!rep.includes(bad), `„${bad}“ im Bericht:\n${rep}`)
})
test('Bericht: Protokoll ist auf 80 Zeilen begrenzt', () => {
  const log = Array.from({ length: 300 }, (_, i) => ({ t: i, level: 'info', text: 'z' + i }))
  const rep = X.buildReport({ version: '1', install: 'Quellcode', electron: '', chrome: '', node: '', distro: '', platform: 'linux', release: '', arch: '', cpus: 1, memGb: 1, jellyfin: false, tracks: 0, sync: '', discord: { enabled: false, connected: false, status: 'aus' }, tools: {}, plugins: [], log })
  assert.strictEqual(rep.split('\n').filter(l => /^\s+\d\d:\d\d:\d\d /.test(l)).length, 80); assert.ok(rep.includes('z299') && !rep.includes('z219 ') )
})

// ---------- Update-Prüfung ----------
test('Versionen: lesen und vergleichen', () => {
  assert.deepStrictEqual(U.parse('v1.2.3').n, [1, 2, 3]); assert.strictEqual(U.parse('1.0.0-beta.1').pre, 'beta.1'); assert.strictEqual(U.parse('1.0.0+build5').pre, '')
  for (const bad of ['', null, 'latest', '1.2', '1.2.3.4', 'v', '1.2.x', '../1.0.0', '1.0.0; rm -rf', '1.0.0 ']) assert.ok(bad === '1.0.0 ' ? U.parse(bad) : !U.parse(bad), String(bad))
  const c = (a, b) => U.compare(U.parse(a), U.parse(b))
  assert.strictEqual(c('1.0.1', '1.0.0'), 1); assert.strictEqual(c('1.0.0', '1.0.1'), -1); assert.strictEqual(c('1.0.0', '1.0.0'), 0)
  assert.strictEqual(c('1.10.0', '1.9.0'), 1, 'Zahlen, nicht Text'); assert.strictEqual(c('2.0.0', '1.99.99'), 1)
  assert.strictEqual(c('1.0.0', '1.0.0-beta.1'), 1, 'fertig ist neuer als Vorabversion'); assert.strictEqual(c('1.0.0-beta.1', '1.0.0'), -1)
})
test('Adresse: nur Seiten dieses Projekts auf github.com', () => {
  const ok = 'https://github.com/jellystream-app/tonwerk/releases/tag/v1.1.0'
  assert.strictEqual(U.releaseUrl(ok), ok); assert.strictEqual(U.releaseUrl(ok + '?x=1#y'), ok)
  for (const bad of ['http://github.com/jellystream-app/tonwerk/releases', 'https://evil.example/jellystream-app/tonwerk/', 'https://github.com.evil.example/jellystream-app/tonwerk/', 'https://github.com/andere/projekt/releases',
    'https://github.com/jellystream-app/tonwerk-fake/releases', 'https://github.com/jellystream-app/tonwerk/../../evil', 'https://user:pw@github.com/jellystream-app/tonwerk/x', 'https://github.com:8443/jellystream-app/tonwerk/x', 'file:///etc/passwd', 'javascript:alert(1)', '', 'kein url', 'https://github.com//jellystream-app/tonwerk//x']) assert.strictEqual(U.releaseUrl(bad), '', bad)
})
const reply = (status, body) => async () => ({ status, body })
const rel = (tag, extra = {}) => ({ tag_name: tag, html_url: `https://github.com/${U.REPO}/releases/tag/${tag}`, draft: false, prerelease: false, ...extra })
test('Prüfung: neuere, gleiche, ältere Version', async () => {
  let r = await U.check({ fetchJson: reply(200, rel('v1.1.0')), current: '1.0.0' }); assert.strictEqual(r.state, 'new'); assert.strictEqual(r.latest, '1.1.0'); assert.match(r.url, /releases\/tag\/v1\.1\.0$/)
  r = await U.check({ fetchJson: reply(200, rel('v1.0.0')), current: '1.0.0' }); assert.strictEqual(r.state, 'current'); assert.strictEqual(r.url, '')
  r = await U.check({ fetchJson: reply(200, rel('v0.9.0')), current: '1.0.0' }); assert.strictEqual(r.state, 'current')
})
test('Prüfung: ohne Veröffentlichung, Entwurf und Vorabversion kein Hinweis', async () => {
  assert.strictEqual((await U.check({ fetchJson: reply(404, null), current: '1.0.0' })).state, 'none')
  assert.strictEqual((await U.check({ fetchJson: reply(200, rel('v9.0.0', { draft: true })), current: '1.0.0' })).state, 'none')
  assert.strictEqual((await U.check({ fetchJson: reply(200, rel('v9.0.0', { prerelease: true })), current: '1.0.0' })).state, 'none')
})
test('Prüfung: Fehler werden gemeldet, nichts wird geworfen', async () => {
  for (const [f, m] of [[reply(403, {}), /begrenzt/], [reply(429, {}), /begrenzt/], [reply(500, {}), /500/], [async () => { throw new Error('ECONNRESET') }, /Verbindung/], [reply(0, null), /Verbindung/], [reply(200, 'text'), /200/], [reply(200, rel('neueste')), /unlesbar/], [async () => null, /Verbindung/]]) {
    const r = await U.check({ fetchJson: f, current: '1.0.0' }); assert.strictEqual(r.state, 'error'); assert.match(r.error, m)
  }
  assert.strictEqual((await U.check({ fetchJson: reply(200, rel('v1.1.0')), current: 'kaputt' })).state, 'error')
})
test('Prüfung: eine fremde Adresse aus der Antwort wird nicht übernommen', async () => {
  const r = await U.check({ fetchJson: reply(200, rel('v1.1.0', { html_url: 'https://evil.example/download.exe' })), current: '1.0.0' })
  assert.strictEqual(r.state, 'new'); assert.strictEqual(r.url, U.FALLBACK_PAGE); assert.ok(r.url.startsWith('https://github.com/jellystream-app/tonwerk/'))
})

test('Ursache: Fehlertext enthält die Ursache dahinter, auch bei Ketten und Texten', () => {
  const inner = Object.assign(new Error('getaddrinfo ENOTFOUND geheim.example'), { code: 'ENOTFOUND' })
  const e = Object.assign(new Error('fetch failed'), { cause: inner })
  assert.match(X.why(e), /fetch failed – ENOTFOUND: getaddrinfo ENOTFOUND/)
  assert.ok(!X.redact(X.why(e), ctx).includes('geheim.example'), 'Rechnername wird trotzdem bereinigt')
  assert.strictEqual(X.why('nur Text'), 'nur Text'); assert.strictEqual(X.why(null), ''); assert.strictEqual(X.why(undefined), '')
  const loop = new Error('a'); loop.cause = loop; assert.doesNotThrow(() => X.why(loop))
  assert.ok(X.why(new Error('x'.repeat(5000))).length <= 200)
})

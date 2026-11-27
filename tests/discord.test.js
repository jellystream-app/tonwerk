// Tests für Discord-Presence und Cover-Auflösung: node --test "tests/*.test.js"
// Ein nachgebauter Discord-Client (Unix-Socket) prüft das Protokoll laut offizieller Dokumentation. Echtes Discord ist hier nicht beteiligt.
const test = require('node:test')
const assert = require('node:assert')
const net = require('node:net')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const D = require('../main/discord')
const C = require('../main/covers')

const wait = ms => new Promise(r => setTimeout(r, ms))
const until = async (f, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await wait(15) } return false }
const ID = '123456789012345678'

// Nachgebautes Discord: nimmt Handshake an, antwortet READY, protokolliert SET_ACTIVITY
function fakeDiscord(dir, { n = 0, reject = false, closeAfterHandshake = false } = {}) {
  const log = [], conns = []
  const srv = net.createServer(s => {
    conns.push(s); let buf = Buffer.alloc(0)
    s.on('data', d => {
      buf = Buffer.concat([buf, d])
      while (buf.length >= 8) {
        const op = buf.readUInt32LE(0), len = buf.readUInt32LE(4); if (buf.length < 8 + len) break
        const msg = JSON.parse(buf.slice(8, 8 + len).toString()); buf = buf.slice(8 + len); log.push({ op, msg })
        if (op === 0) { if (closeAfterHandshake) return s.write(D.frame(2, { code: 4000, message: 'Invalid Client ID' })); s.write(D.frame(1, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1 } })) }
        else if (op === 1 && msg.cmd === 'SET_ACTIVITY') s.write(D.frame(1, reject ? { cmd: 'SET_ACTIVITY', evt: 'ERROR', data: { code: 4000, message: 'abgelehnt' }, nonce: msg.nonce } : { cmd: 'SET_ACTIVITY', evt: null, data: {}, nonce: msg.nonce }))
      }
    })
    s.on('error', () => {})
  })
  const file = path.join(dir, `discord-ipc-${n}`)
  return new Promise(res => srv.listen(file, () => res({ srv, log, conns, file, close: () => { conns.forEach(c => c.destroy()); srv.close() } })))
}
// Sicherheitsnetz: Alle Tests laufen mit einem leeren Laufzeitordner, nie mit dem echten. Ein Fehler in der Suche kann so nie ein echtes Discord erreichen.
const SAFE = fs.mkdtempSync(path.join(os.tmpdir(), 'twsafe-')); process.env.XDG_RUNTIME_DIR = SAFE; process.env.TMPDIR = SAFE; process.env.TMP = SAFE; process.env.TEMP = SAFE
process.on('exit', () => { try { fs.rmSync(SAFE, { recursive: true, force: true }) } catch { /* weg */ } })
// Räumt nach jedem Test auf, auch bei Fehlschlag: sonst halten offene Sockets und Zeitgeber den Prozess am Leben
function env(t, opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twd-')); const made = []
  t.after(() => { for (const x of made) { try { x() } catch { /* schon zu */ } } fs.rmSync(dir, { recursive: true, force: true }) })
  return { dir, track: x => { made.push(() => x.close()); return x } }
}
const T = (o = {}) => ({ id: 'jf:1', title: 'Lied', artist: 'Band', album: 'Album', duration: 200, ...o })
const IMG = 'https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg'

test('Rahmenformat: Opcode und Länge sind 32 Bit little endian', () => {
  const f = D.frame(1, { a: 1 }); assert.strictEqual(f.readUInt32LE(0), 1); assert.strictEqual(f.readUInt32LE(4), f.length - 8); assert.deepStrictEqual(JSON.parse(f.slice(8)), { a: 1 })
  const h = D.frame(0, { v: 1, client_id: ID }); assert.strictEqual(h.readUInt32LE(4), 40)    // gleiche Länge wie im Beispiel der Doku (45 mit anderer ID-Länge)
})

test('Textfelder: 2 bis 128 Zeichen, keine Steuerzeichen', () => {
  assert.strictEqual(D.fit('a'), 'a '); assert.strictEqual(D.fit(''), ''); assert.strictEqual(D.fit('x'.repeat(300)).length, 128)
  assert.strictEqual(D.fit('Zeile\neins\tzwei'), 'Zeile eins zwei'); assert.ok(D.fit('x'.repeat(300)).endsWith('…'))
})

test('Bilder: nur öffentliche Hosts, nie Zugangsschlüssel oder fremde Server', () => {
  for (const u of [IMG, 'https://lh3.googleusercontent.com/abc=w512-h512', 'https://i.ytimg.com/vi/x/hq.jpg', 'https://yt3.ggpht.com/a']) assert.ok(D.publicImage(u), u)
  for (const u of ['http://is1-ssl.mzstatic.com/a.jpg', 'https://jellyfin.example.org/Items/abc/Images/Primary?api_key=GEHEIM', 'https://192.168.1.5/a.jpg', 'https://evil.example/mzstatic.com/a.jpg', 'https://mzstatic.com.evil.example/a.jpg',
    'https://user:pw@is1-ssl.mzstatic.com/a.jpg', 'https://is1-ssl.mzstatic.com:8443/a.jpg', 'https://lh3.googleusercontent.com/a?token=geheim', 'file:///etc/passwd', 'tw://img/jf:abc', '', 'kein-url', 'https://is1-ssl.mzstatic.com/' + 'a'.repeat(300)]) assert.strictEqual(D.publicImage(u), '', u)
})

test('Aktivität: Hört-Typ, Titel, Künstler, Cover, Zeitleiste', () => {
  const now = 1_000_000_000_000
  const a = D.buildActivity(T(), true, 30, 200, IMG, now)
  assert.strictEqual(a.type, 2); assert.strictEqual(a.details, 'Lied'); assert.strictEqual(a.state, 'Band'); assert.strictEqual(a.assets.large_image, IMG); assert.strictEqual(a.assets.large_text, 'Album')
  assert.strictEqual(a.timestamps.start, now - 30000); assert.strictEqual(a.timestamps.end, now - 30000 + 200000)
  assert.strictEqual(D.buildActivity(T(), false, 30, 200, IMG, now).timestamps, undefined)        // pausiert: keine laufende Leiste
  assert.strictEqual(D.buildActivity(T(), true, 0, 0, '', now).assets, undefined)                  // ohne Cover: keine Bilder
  assert.strictEqual(D.buildActivity(T(), true, 0, 200, 'https://jellyfin.example.org/x?api_key=GEHEIM', now).assets, undefined)
  assert.strictEqual(D.buildActivity(null, true), null)
  assert.strictEqual(D.buildActivity(T({ artist: 'A, B, C, D, E' }), true, 0, 200, '', now).state, 'A, B, C')
})

test('Verbindung: Handshake, READY, Status wird gesetzt und gelöscht', async t => {
  const e = env(t); const dir = e.dir; const f = e.track(await fakeDiscord(dir))
  const d = e.track(D.create({ dir })); d.configure({ enabled: true, appId: ID })
  assert.ok(await until(() => d.status().connected), 'verbunden')
  const hs = f.log.find(x => x.op === 0); assert.deepStrictEqual(hs.msg, { v: 1, client_id: ID })
  d.update({ track: T(), playing: true, pos: 5, dur: 200, cover: IMG })
  assert.ok(await until(() => f.log.some(x => x.msg.cmd === 'SET_ACTIVITY' && x.msg.args.activity)), 'Status gesendet')
  const set = f.log.find(x => x.msg.cmd === 'SET_ACTIVITY' && x.msg.args.activity).msg
  assert.strictEqual(set.args.activity.type, 2); assert.strictEqual(set.args.activity.assets.large_image, IMG); assert.ok(set.nonce); assert.strictEqual(set.args.pid, process.pid)
  d.clear(); assert.ok(await until(() => f.log.some(x => x.msg.cmd === 'SET_ACTIVITY' && !x.msg.args.activity)), 'Status gelöscht')
})

test('Ausschalten löscht den Status und trennt', async t => {
  const e = env(t); const dir = e.dir; const f = e.track(await fakeDiscord(dir))
  const d = e.track(D.create({ dir })); d.configure({ enabled: true, appId: ID }); await until(() => d.status().connected)
  d.update({ track: T(), playing: true, pos: 0, dur: 200, cover: '' }); await until(() => f.log.some(x => x.msg.args && x.msg.args.activity))
  d.configure({ enabled: false, appId: ID })
  assert.ok(await until(() => f.log.some(x => x.msg.cmd === 'SET_ACTIVITY' && !x.msg.args.activity)), 'beim Ausschalten gelöscht')
  assert.strictEqual(d.status().status, 'aus'); assert.ok(await until(() => f.conns.every(c => c.destroyed)), 'getrennt')
})

test('Schnelle Wechsel: es zählt nur der neueste Stand, mit Mindestabstand', async t => {
  const e = env(t); const dir = e.dir; const f = e.track(await fakeDiscord(dir))
  const d = e.track(D.create({ dir })); d.configure({ enabled: true, appId: ID }); await until(() => d.status().connected)
  d.update({ track: T({ title: 'Erster' }), playing: true, pos: 0, dur: 200, cover: '' })
  for (const n of ['Zweiter', 'Dritter', 'Vierter', 'Fünfter']) d.update({ track: T({ title: n }), playing: true, pos: 0, dur: 200, cover: '' })
  assert.ok(await until(() => f.log.filter(x => x.msg.cmd === 'SET_ACTIVITY').some(x => x.msg.args.activity && x.msg.args.activity.details === 'Fünfter'), 9000), 'letzter Stand kommt an')
  const titles = f.log.filter(x => x.msg.cmd === 'SET_ACTIVITY' && x.msg.args.activity).map(x => x.msg.args.activity.details)
  assert.ok(titles.length <= 2, 'Zwischenstände übersprungen: ' + titles.join(','))
})

test('Falsche Anwendungs-ID: Fehler wird gemeldet, kein Absturz', async t => {
  const e = env(t); const dir = e.dir; const f = e.track(await fakeDiscord(dir, { closeAfterHandshake: true }))
  const d = e.track(D.create({ dir })); d.configure({ enabled: true, appId: ID })
  assert.ok(await until(() => d.status().status === 'fehler'), 'Status fehler'); assert.match(d.status().error, /Invalid Client ID/)
})

test('Ungültige ID wird nicht benutzt, kein Discord vorhanden stürzt nicht ab', async t => {
  const e = env(t); const dir = e.dir          // leerer Ordner: es gibt nirgends ein Discord
  const d = e.track(D.create({ dir })); d.configure({ enabled: true, appId: 'abc' }); assert.strictEqual(d.status().status, 'id-fehlt')
  d.configure({ enabled: true, appId: ID }); assert.ok(await until(() => d.status().status === 'suche')); assert.match(d.status().error, /nicht gefunden/)
  d.update({ track: T(), playing: true, pos: 0, dur: 100, cover: '' }); d.clear()
})

test('Discord startet später: Verbindung wird nachgeholt', async t => {
  const e = env(t); const dir = e.dir
  const d = e.track(D.create({ dir })); d.configure({ enabled: true, appId: ID }); await until(() => d.status().status === 'suche')
  const f = e.track(await fakeDiscord(dir)); d.update({ track: T(), playing: true, pos: 0, dur: 100, cover: '' })
  assert.ok(await until(() => d.status().connected, 12000), 'nachträglich verbunden')
  assert.ok(await until(() => f.log.some(x => x.msg.args && x.msg.args.activity), 5000), 'Status direkt nach dem Verbinden gesendet')
})

// ---------- Cover-Auflösung ----------
const mem = () => { const m = new Map(); return { cget: k => m.get(k) || null, cset: (k, v) => m.set(k, { v, ts: Date.now() }), m } }
const ITUNES = { results: [{ trackName: 'Lied', artistName: 'Band', collectionName: 'Album', trackTimeMillis: 200000, artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg' }] }
const YT = [{ title: 'Lied', artist: 'Band', albumArtist: 'Band', duration: 200, coverUrl: 'https://lh3.googleusercontent.com/abc=w60-h60-l90-rj' }]

test('Cover: der schnellere Dienst gewinnt', async () => {
  const slow = C.create({ store: mem(), fetchJson: async () => { await wait(300); return ITUNES }, ytSearch: async () => { await wait(20); return YT } })
  assert.match(await slow.resolve(T()), /googleusercontent\.com\/abc=w512-h512/)
  const slow2 = C.create({ store: mem(), fetchJson: async () => { await wait(20); return ITUNES }, ytSearch: async () => { await wait(300); return YT } })
  assert.match(await slow2.resolve(T()), /mzstatic\.com\/.*600x600bb/)
})
test('Cover: fällt ein Dienst aus oder findet nichts, hilft der andere', async () => {
  const a = C.create({ store: mem(), fetchJson: async () => { throw new Error('offline') }, ytSearch: async () => YT }); assert.ok(await a.resolve(T()))
  const b = C.create({ store: mem(), fetchJson: async () => ({ results: [] }), ytSearch: async () => YT }); assert.ok(await b.resolve(T()))
  const c = C.create({ store: mem(), fetchJson: async () => ITUNES, ytSearch: async () => { throw new Error('x') } }); assert.ok(await c.resolve(T()))
  const none = C.create({ store: mem(), fetchJson: async () => ({ results: [] }), ytSearch: async () => [] }); assert.strictEqual(await none.resolve(T()), '')
})
test('Cover: falscher Titel wird nicht genommen', async () => {
  const c = C.create({ store: mem(), fetchJson: async () => ({ results: [{ trackName: 'Ganz anderes Lied', artistName: 'Band', collectionName: 'x', trackTimeMillis: 200000, artworkUrl100: 'https://is1-ssl.mzstatic.com/a/100x100bb.jpg' }] }), ytSearch: async () => [] })
  assert.strictEqual(await c.resolve(T()), '')
})
test('Cover: Ergebnis wird gemerkt, auch "nichts gefunden"', async () => {
  const st = mem(); let n = 0; const c = C.create({ store: st, fetchJson: async () => { n++; return ITUNES }, ytSearch: async () => { n++; return [] } })
  await c.resolve(T()); await c.resolve(T()); assert.strictEqual(n, 2, 'zweiter Aufruf ohne Netz')
  let m = 0; const e = C.create({ store: mem(), fetchJson: async () => { m++; return { results: [] } }, ytSearch: async () => { m++; return [] } })
  await e.resolve(T()); await e.resolve(T()); assert.strictEqual(m, 2, 'auch Fehlschläge werden gemerkt')
})
test('Cover: Hängt ein Dienst, kommt trotzdem nach der Frist eine Antwort', async () => {
  const c = C.create({ store: mem(), timeout: 120, fetchJson: () => new Promise(() => {}), ytSearch: () => new Promise(() => {}) })
  const t0 = Date.now(); assert.strictEqual(await c.resolve(T()), ''); assert.ok(Date.now() - t0 < 1000)
})
test('Cover: YouTube-Titel nutzen ihr eigenes öffentliches Cover, Jellyfin-Adressen nie', async () => {
  const c = C.create({ store: mem(), fetchJson: async () => ({ results: [] }), ytSearch: async () => [] })
  assert.match(await c.resolve({ ...T(), src: 'yt', coverUrl: 'https://lh3.googleusercontent.com/z=w60-h60-l90-rj' }), /googleusercontent/)
  assert.strictEqual(await c.resolve({ ...T(), src: 'jf', coverUrl: 'https://jellyfin.example.org/Items/x/Images/Primary?api_key=GEHEIM' }), '')
  assert.strictEqual(await c.resolve({ ...T(), src: 'yt', coverUrl: 'https://jellyfin.example.org/x?api_key=GEHEIM' }), '')
})
test('Cover: gleichzeitige Anfragen für denselben Titel teilen sich eine Suche', async () => {
  let n = 0; const c = C.create({ store: mem(), fetchJson: async () => { n++; await wait(40); return ITUNES }, ytSearch: async () => { n++; await wait(40); return YT } })
  await Promise.all([c.resolve(T()), c.resolve(T()), c.resolve(T())]); assert.strictEqual(n, 2)
})

test('Cover-Abgleich: gleicher Titel ja, Teiltreffer und Varianten nein', () => {
  const q = { t: 'Lied', a: 'Band', al: 'Album', d: 200 }
  const mk = (title, o = {}) => ({ title, artist: 'Band', albumArtist: 'Band', album: 'Album', duration: 200, ...o })
  assert.ok(C.exact(q, [mk('Lied')])); assert.ok(C.exact(q, [mk('Lied (Remastered 2011)')])); assert.ok(C.exact(q, [mk('Lied - 2011 Remaster')]))
  for (const c of [mk('Ganz anderes Lied'), mk('Lied zwei'), mk('Lied', { artist: 'Anderer', albumArtist: 'Anderer' }), mk('Lied', { duration: 260 }), mk('Lied (Live)'), mk('Lied (Sped Up)'), mk('Lied (Remix)')]) assert.strictEqual(C.exact(q, [c]), null, c.title)
  assert.strictEqual(C.exact(q, [mk('Lied (Live)'), mk('Lied')]).title, 'Lied', 'bevorzugt die Studio-Fassung')
  assert.ok(C.exact({ ...q, d: 0 }, [mk('Lied', { duration: 999 })]), 'ohne bekannte Dauer wird sie nicht geprüft')
})

test('Fast gleiche Meldungen (Zeitrundung) gehen nicht doppelt raus, echte Sprünge schon', async t => {
  const e = env(t); const dir = e.dir; const f = e.track(await fakeDiscord(dir)); const d = e.track(D.create({ dir }))
  d.configure({ enabled: true, appId: ID }); await until(() => d.status().connected)
  const n = () => f.log.filter(x => x.msg.cmd === 'SET_ACTIVITY' && x.msg.args.activity).length
  const t0 = Date.now()
  d.update({ track: T(), playing: true, pos: 10, dur: 200, cover: IMG }); await until(() => n() === 1)
  await wait(4300)                                                       // Mindestabstand abwarten; die Wiedergabe läuft in dieser Zeit weiter
  const played = 10 + (Date.now() - t0) / 1000                            // echte Position jetzt (wie sie der Player melden würde)
  d.update({ track: T(), playing: true, pos: played + 0.04, dur: 200, cover: IMG }); await wait(500)
  assert.strictEqual(n(), 1, 'Abweichung von 40 ms gegenüber dem erwarteten Verlauf wird nicht gesendet')
  d.update({ track: T(), playing: true, pos: played + 50, dur: 200, cover: IMG })
  assert.ok(await until(() => n() === 2, 6000), 'Sprung um 50 s wird gesendet')
})

// ---------- Socket-Suche ----------
// Baut eine Laufzeitordner-Attrappe mit den Orten, an denen verschiedene Discord-Programme ihren Socket ablegen
function runtime(t, layout) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twr-')); const srvs = []
  t.after(() => { for (const x of srvs) { try { x.close() } catch { /* zu */ } } fs.rmSync(root, { recursive: true, force: true }) })
  const old = process.env.XDG_RUNTIME_DIR; process.env.XDG_RUNTIME_DIR = root; t.after(() => { if (old === undefined) delete process.env.XDG_RUNTIME_DIR; else process.env.XDG_RUNTIME_DIR = old })
  const oldT = process.env.TMPDIR; process.env.TMPDIR = path.join(root, 'leer'); t.after(() => { if (oldT === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = oldT })
  return Promise.all(layout.map(rel => new Promise(res => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); const sv = net.createServer(s => s.on('error', () => {})); srvs.push(sv); sv.listen(p, () => res(p)) }))).then(paths => ({ root, paths }))
}
test('Socket-Suche: erkennt Vesktop (Flatpak), Discord, Snap und mehrere gleichzeitig', async t => {
  const r = await runtime(t, ['.flatpak/dev.vencord.Vesktop/xdg-run/discord-ipc-0', 'app/com.discordapp.Discord/discord-ipc-0', 'snap.discord/discord-ipc-0', 'discord-ipc-1'])
  const found = D.discover(); const names = found.map(x => x.name)
  assert.strictEqual(found.length, 4, JSON.stringify(found)); assert.ok(names.includes('Vesktop')); assert.ok(names.includes('Discord (Flatpak)')); assert.ok(names.includes('discord')); assert.ok(names.includes('Discord'))
})
test('Socket-Suche: derselbe Socket über zwei Wege zählt nur einmal', async t => {
  const r = await runtime(t, ['app/dev.vencord.Vesktop/discord-ipc-0'])
  fs.mkdirSync(path.join(r.root, '.flatpak/dev.vencord.Vesktop'), { recursive: true })
  try { fs.symlinkSync(path.join(r.root, 'app/dev.vencord.Vesktop'), path.join(r.root, '.flatpak/dev.vencord.Vesktop/xdg-run')) } catch { /* nicht möglich */ }
  assert.strictEqual(D.discover().length, 1)
})
test('Socket-Suche: Datei, die kein Socket ist, und tote Einträge werden übergangen', async t => {
  const r = await runtime(t, ['discord-ipc-3'])
  fs.writeFileSync(path.join(r.root, 'discord-ipc-0'), 'x'); fs.mkdirSync(path.join(r.root, 'discord-ipc-2'))
  const f = D.discover(); assert.strictEqual(f.length, 1); assert.ok(f[0].path.endsWith('discord-ipc-3'))
})
test('Socket-Suche: eigener Pfad (Socket oder Ordner) hat Vorrang, ungültiger liefert nichts', async t => {
  const r = await runtime(t, ['discord-ipc-0', 'eigener/ordner/discord-ipc-5'])
  assert.strictEqual(D.resolveTarget(path.join(r.root, 'eigener/ordner/discord-ipc-5')).length, 1)
  assert.strictEqual(D.resolveTarget(path.join(r.root, 'eigener/ordner')).length, 1, 'Ordner mit Socket')
  assert.strictEqual(D.resolveTarget('/gibt/es/nicht').length, 0); assert.strictEqual(D.resolveTarget(r.root + '/discord-ipc-0').length, 1)
  assert.ok(D.resolveTarget('').length >= 1, 'leer = automatisch')
})
test('Verbindung über einen gewählten Pfad: genau dieser Socket wird benutzt', async t => {
  const e = env(t); const a = e.track(await fakeDiscord(e.dir, { n: 0 })); const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'twd2-')); t.after(() => fs.rmSync(dir2, { recursive: true, force: true }))
  const b = e.track(await fakeDiscord(dir2, { n: 7 })); const d = e.track(D.create({ dir: e.dir }))
  d.configure({ enabled: true, appId: ID, socket: b.file }); assert.ok(await until(() => d.status().connected))
  assert.ok(b.log.some(x => x.op === 0), 'gewählter Socket bekam den Handshake'); assert.strictEqual(a.log.length, 0, 'der andere blieb unberührt'); assert.strictEqual(d.status().using, b.file)
})
test('Mehrere Discords: schlägt der erste fehl, wird der nächste versucht', async t => {
  const e = env(t); const dead = path.join(e.dir, 'discord-ipc-0'); fs.writeFileSync(dead, '')                       // kein Socket
  const ok = e.track(await fakeDiscord(e.dir, { n: 1 })); const d = e.track(D.create({ dir: e.dir })); d.configure({ enabled: true, appId: ID })
  assert.ok(await until(() => d.status().connected)); assert.ok(ok.log.some(x => x.op === 0))
})

test('Isolierung: mit angegebenem Ordner wird nie der echte Laufzeitordner durchsucht', async t => {
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'twreal-')); t.after(() => fs.rmSync(real, { recursive: true, force: true }))
  const old = process.env.XDG_RUNTIME_DIR; process.env.XDG_RUNTIME_DIR = real; t.after(() => { process.env.XDG_RUNTIME_DIR = old })
  const f = await fakeDiscord(real, { n: 0 }); t.after(() => f.close())          // ein "echtes" Discord im Laufzeitordner
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'twempty-')); t.after(() => fs.rmSync(empty, { recursive: true, force: true }))
  assert.strictEqual(D.discover(empty).length, 0, 'bei angegebenem Ordner wird nur dieser durchsucht')
  const d = D.create({ dir: empty }); t.after(() => d.close()); d.configure({ enabled: true, appId: ID }); await wait(600)
  assert.strictEqual(f.log.length, 0, 'das Discord im Laufzeitordner hat nichts erhalten'); assert.strictEqual(d.status().connected, false)
  assert.ok(D.discover().length >= 1, 'ohne Vorgabe wird der Laufzeitordner durchsucht')
})

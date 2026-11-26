// Sicherheitstests für das Plugin-System (ohne Electron): node --test "tests/*.test.js"
const test = require('node:test')
const assert = require('node:assert')
const zlib = require('node:zlib')
const { util: U } = require('../main/plugins_util')

const M = { id: 'demo-plugin', name: 'Demo', version: '1.0.0', api: 1, main: 'main.js', permissions: ['events'] }
const pkg = (m, files) => zlib.gzipSync(Buffer.from(JSON.stringify({ manifest: m, files })))
const throws = (f, re) => assert.throws(f, re || Error)

test('Manifest: gültig und ungültig', () => {
  assert.ok(U.parseManifest(M))
  throws(() => U.parseManifest({ ...M, api: 2 }), /API/)
  throws(() => U.parseManifest({ ...M, id: '../Evil' }))
  throws(() => U.parseManifest({ ...M, permissions: ['fs'] }), /unbekannte/)
  for (const h of ['127.0.0.1', '*.com', 'localhost']) throws(() => U.parseManifest({ ...M, permissions: ['network:' + h] }))
  for (const f of ['../x.js', '/etc/passwd', 'a.html']) throws(() => U.parseManifest({ ...M, main: f }))
  throws(() => U.parseManifest({ ...M, main: '' }))
})

test('Paket: Pfade, Typen, Größen', () => {
  assert.ok(U.readPackage(pkg(M, { 'main.js': '1' })))
  throws(() => U.readPackage(Buffer.from('hallo')), /Keine gültige/)
  for (const n of ['../../.bashrc', '/tmp/x.js', 'a.node', 'a.sh', 'a.exe', 'plugin.json']) throws(() => U.readPackage(pkg(M, { 'main.js': '1', [n]: 'x' })), /nicht erlaubt/)
  throws(() => U.readPackage(pkg(M, { 'x.js': '1' })), /fehlt/)
  throws(() => U.readPackage(pkg(M, { 'main.js': 'a'.repeat(1024 * 1024 + 1) })), /zu groß/)
  throws(() => U.readPackage(pkg(M, { 'main.js': '1', 'a.js': 'a'.repeat(1e6), 'b.js': 'a'.repeat(1e6), 'c.js': 'a'.repeat(1e6), 'd.js': 'a'.repeat(3e5) })), /zu groß/)
  assert.ok(U.readPackage(pkg(M, { 'main.js': '1', 'a.js': 'a'.repeat(1e6), 'b.js': 'a'.repeat(1e6), 'c.js': 'a'.repeat(1e6) })))
  throws(() => U.readPackage(zlib.gzipSync(Buffer.alloc(20 * 1024 * 1024, 97))))
})

test('Theme-CSS: Umgehungen werden abgelehnt', () => {
  const bad = ['@import url(https://x.y/a.css);', '@im/**/port url(x);', 'a{background:u\\72l(https://x.y/p)}', 'a{--b:url(https://x.y/p.gif)}', 'a{background:image("https://x.y/p.png")}',
    'a{background:image-set("https://x.y/p.png" 1x)}', 'a{background:-webkit-image-set(url(https://x.y/p.png) 1x)}', '@font-face{font-family:x;src:url(https://x.y/f.woff)}',
    'a{background:src("https://x.y/p.png")}', 'a{background:url(javascript:alert(1))}', 'a{background:URL(https://x.y/p.gif)}', 'a{width:expression(alert(1))}']
  for (const c of bad) throws(() => U.cleanCss(c), undefined)
  for (const c of [':root{--accent:#f00}', 'a{background:url(data:image/png;base64,iVBOR)}', '.card{border-radius:2px} @media (max-width:600px){a{margin:0}}']) assert.ok(U.cleanCss(c))
})

test('Netzwerk: nur freigegebene https-Hosts', async () => {
  const G = ['network:example.com']
  for (const u of ['http://example.com/', 'https://evil.com/', 'https://example.com.evil.com/', 'https://notexample.com/', 'https://93.184.216.34/', 'https://[::1]/', 'https://user:pw@example.com/', 'file:///etc/passwd', 'kein-url'])
    await assert.rejects(() => U.checkUrl(G, u), undefined, u)
  await assert.rejects(() => U.checkUrl(['network:localhost'], 'https://localhost/'))
})

test('Interne Adressbereiche', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.10', '172.16.0.1', '172.31.255.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.1.1']) assert.ok(U.isPrivateIp(ip), ip)
  for (const ip of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.ok(!U.isPrivateIp(ip), ip)
})

test('HTML ist erlaubt (für Seiten), andere ausführbare Typen nicht', () => {
  assert.ok(U.readPackage(pkg(M, { 'main.js': '1', 'a.html': '<p>x</p>' })))
  for (const n of ['a.htm', 'a.svgz', 'a.wasm', 'a.mjs', 'a.php']) throws(() => U.readPackage(pkg(M, { 'main.js': '1', [n]: 'x' })), /nicht erlaubt/)
})

test('Seiten: Manifest-Regeln', () => {
  const P = { ...M, main: '', permissions: ['library'], pages: [{ id: 'stats', title: 'Statistik', file: 'stats.html' }] }
  assert.strictEqual(U.parseManifest(P).pages.length, 1)
  assert.ok(U.parseManifest({ ...P, pages: [] , main: 'main.js' }))
  for (const bad of [
    [{ id: 'Gross', title: 'x', file: 'a.html' }], [{ id: 'a', title: '', file: 'a.html' }], [{ id: 'a', title: 'x'.repeat(31), file: 'a.html' }],
    [{ id: 'a', title: 'x', file: '../a.html' }], [{ id: 'a', title: 'x', file: '/a.html' }], [{ id: 'a', title: 'x', file: 'a.js' }], [{ id: 'a', title: 'x', file: '__bridge.html' }],
    [{ id: 'a', title: 'x', file: 'a.html' }, { id: 'a', title: 'y', file: 'b.html' }],
    Array.from({ length: 6 }, (_, i) => ({ id: 'p' + i, title: 'x', file: 'a.html' })),
  ]) throws(() => U.parseManifest({ ...P, pages: bad }))
  throws(() => U.parseManifest({ ...P, pages: 'x' }))
  for (const p of ['library', 'history', 'player', 'control', 'audio']) assert.ok(U.parseManifest({ ...P, permissions: [p] }))
})

test('Seiten: Paket', () => {
  const P = { ...M, main: '', permissions: [], pages: [{ id: 'a', title: 'A', file: 'a.html' }] }
  assert.ok(U.readPackage(pkg(P, { 'a.html': '<p>x</p>' })))
  throws(() => U.readPackage(pkg(P, {})), /fehlt/)
  throws(() => U.readPackage(pkg(P, { 'a.html': 'x', '__bridge.js': 'x' })), /nicht erlaubt/)
  throws(() => U.readPackage(pkg(P, { 'a.html': 'x', 'sub/__x.html': 'x' })), /nicht erlaubt/)
})

test('main muss .js sein, theme .css', () => {
  throws(() => U.parseManifest({ ...M, main: 'a.html' }))
  throws(() => U.parseManifest({ ...M, main: '', theme: 'a.js' }))
  throws(() => U.parseManifest({ ...M, main: '__x.js' }))
})

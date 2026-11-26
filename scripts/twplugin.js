#!/usr/bin/env node
// Plugin-Werkzeug: node scripts/twplugin.js pack <ordner> [ausgabe.twplugin] | check <ordner|datei.twplugin> | new <id> | index <ordner> <basis-url>
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto')
const { util } = require('../main/plugins_util')
const [, , cmd, arg, out] = process.argv
const die = m => { console.error('Fehler: ' + m); process.exit(1) }
const ALLOWED = new Set(['.js', '.css', '.json', '.md', '.txt', '.svg'])

function readDir(dir) {
  const mf = path.join(dir, 'plugin.json'); if (!fs.existsSync(mf)) die('plugin.json fehlt in ' + dir)
  const manifest = util.parseManifest(JSON.parse(fs.readFileSync(mf, 'utf8'))); const files = {}
  const walk = d => { for (const n of fs.readdirSync(d)) { const f = path.join(d, n); const rel = path.relative(dir, f).split(path.sep).join('/')
    if (n.startsWith('.') || n === 'node_modules' || rel === 'plugin.json' || n.endsWith('.twplugin')) continue
    if (fs.statSync(f).isDirectory()) walk(f); else if (ALLOWED.has(path.extname(n))) files[rel] = fs.readFileSync(f, 'utf8'); else console.warn('übersprungen (Dateityp nicht erlaubt): ' + rel) } }
  walk(dir); return { manifest, files }
}
if (cmd === 'pack' && arg) {
  const pkg = readDir(arg); const buf = zlib.gzipSync(Buffer.from(JSON.stringify(pkg)))
  const file = out || `${pkg.manifest.id}-${pkg.manifest.version}.twplugin`; fs.writeFileSync(file, buf)
  util.readPackage(buf); if (pkg.manifest.theme) util.cleanCss(pkg.files[pkg.manifest.theme])
  console.log(`${file}\n  ${pkg.manifest.name} ${pkg.manifest.version}, ${Object.keys(pkg.files).length} Dateien, ${buf.length} Bytes\n  sha256 ${crypto.createHash('sha256').update(buf).digest('hex')}\n  Berechtigungen: ${pkg.manifest.permissions.join(', ') || 'keine'}`)
} else if (cmd === 'check' && arg) {
  try {
    const pkg = fs.statSync(arg).isDirectory() ? readDir(arg) : util.readPackage(fs.readFileSync(arg))
    if (pkg.manifest.theme) util.cleanCss(pkg.files[pkg.manifest.theme])
    console.log(`OK: ${pkg.manifest.name} ${pkg.manifest.version} (${pkg.manifest.id}), Berechtigungen: ${pkg.manifest.permissions.join(', ') || 'keine'}`)
  } catch (e) { die(e.message) }
} else if (cmd === 'new' && arg) {
  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(arg)) die('id: Kleinbuchstaben, Ziffern, Bindestriche (3 bis 40 Zeichen)')
  if (fs.existsSync(arg)) die(arg + ' existiert schon')
  fs.mkdirSync(arg)
  fs.writeFileSync(path.join(arg, 'plugin.json'), JSON.stringify({ id: arg, name: arg, version: '0.1.0', api: 1, description: '', author: '', license: 'MIT', main: 'main.js', permissions: ['events'] }, null, 2) + '\n')
  fs.writeFileSync(path.join(arg, 'main.js'), "// Läuft in einem abgeschotteten Fenster. Verfügbar ist nur das Objekt `tw`.\ntw.on('track:start', ({ track }) => {\n  tw.log('Läuft jetzt:', track.artist, '–', track.title)\n})\n")
  console.log(`Plugin-Ordner „${arg}“ angelegt. Dann: node scripts/twplugin.js pack ${arg}`)
} else if (cmd === 'index' && arg && out) {
  // Marktplatz-Index aus allen .twplugin-Dateien eines Ordners
  let base; try { base = new URL(out) } catch { die('Basis-Adresse ungültig') }
  if (base.protocol !== 'https:') die('Die Basis-Adresse muss mit https:// beginnen')
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  const files = fs.readdirSync(arg).filter(f => f.endsWith('.twplugin')).sort(); if (!files.length) die('Keine .twplugin-Dateien in ' + arg)
  const plugins = [], seen = new Set()
  for (const f of files) {
    const buf = fs.readFileSync(path.join(arg, f)); let pkg
    try { pkg = util.readPackage(buf); if (pkg.manifest.theme) util.cleanCss(pkg.files[pkg.manifest.theme]) } catch (e) { die(`${f}: ${e.message}`) }
    const m = pkg.manifest; const key = m.id + '@' + m.version; if (seen.has(key)) die('Doppelt: ' + key); seen.add(key)
    plugins.push({ id: m.id, name: m.name, version: m.version, description: m.description, author: m.author, permissions: m.permissions, download: new URL(encodeURIComponent(f), base).href, sha256: crypto.createHash('sha256').update(buf).digest('hex') })
  }
  fs.writeFileSync(path.join(arg, 'index.json'), JSON.stringify({ version: 1, plugins }, null, 2) + '\n')
  console.log(`${path.join(arg, 'index.json')}: ${plugins.length} Plugin(s)`)
} else die('Aufruf: twplugin.js pack <ordner> [ausgabe] | check <ordner|datei> | new <id> | index <ordner> <https-basis>')

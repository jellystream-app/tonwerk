// Tests für den Titelabgleich beim Spotify-Import: node --test "tests/*.test.js"
const test = require('node:test')
const assert = require('node:assert')
const m = require('../main/spmatch')

test('Titelnamen werden vergleichbar gemacht', () => {
  assert.strictEqual(m.nt('Bohemian Rhapsody - Remastered 2011'), 'bohemian rhapsody')
  assert.strictEqual(m.nt('Sorry (feat. Drake)'), 'sorry')
  assert.strictEqual(m.nt('Empire State of Mind (Part II) Broken Down'), 'empire state of mind part ii broken down')
})

test('Abgleich mit der Bibliothek', () => {
  const idx = m.buildIdx([{ id: 'jf:1', title: 'Bohemian Rhapsody (Remastered 2011)', artist: 'Queen', albumArtist: 'Queen', album: 'A Night at the Opera', duration: 355 },
    { id: 'jf:2', title: 'Empire State Of Mind', artist: 'JAY-Z, Alicia Keys', albumArtist: 'JAY-Z', album: 'x', duration: 276 }])
  assert.strictEqual(m.find(idx, { t: 'Bohemian Rhapsody - Remastered 2011', a: 'Queen', al: '', d: 354 }).id, 'jf:1')
  assert.strictEqual(m.find(idx, { t: 'Empire State of Mind', a: 'Alicia Keys', al: '', d: 0 }).id, 'jf:2')
  assert.strictEqual(m.find(idx, { t: 'Empire State of Mind (Part II) Broken Down', a: 'Alicia Keys', al: '', d: 0 }), null)
})

test('YouTube-Kandidaten: Live, Sped-up und falsche Dauer fallen durch', () => {
  const c = [{ title: 'Blinding Lights (Live)', artist: 'The Weeknd', duration: 240 }, { title: 'Blinding Lights', artist: 'The Weeknd', duration: 200 }, { title: 'Blinding Lights - Sped Up', artist: 'x', duration: 130 }]
  assert.strictEqual(m.bestYt({ t: 'Blinding Lights', a: 'The Weeknd', d: 200 }, c).title, 'Blinding Lights')
  assert.strictEqual(m.bestYt({ t: 'Song X', a: 'Y', d: 100 }, c), null)
})

test('CSV mit Anführungszeichen, Komma und BOM', () => {
  const fs = require('fs'), os = require('os'), path = require('path')
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-')); const f = path.join(d, 'liked_songs.csv')
  fs.writeFileSync(f, '﻿Track Name,Artist Name(s),Album Name,Duration (ms)\n"Hello, World","A;B",Alb,200000\n')
  const r = m.parseFiles([f]); fs.rmSync(d, { recursive: true })
  assert.deepStrictEqual(r.favs.map(x => [x.t, x.a, x.d]), [['Hello, World', 'A', 200]])
})

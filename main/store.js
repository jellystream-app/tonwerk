// Lokaler Speicher: SQLite (node:sqlite), Einstellungen, Events, Downloads, Cache
const { DatabaseSync } = require('node:sqlite')
const path = require('path')
const fs = require('fs')
const os = require('os')

const DIR = process.env.TONWERK_DATA || path.join(os.homedir(), '.config', 'tonwerk')
fs.mkdirSync(DIR, { recursive: true })
const db = new DatabaseSync(path.join(DIR, 'tonwerk.db'))
db.exec(`
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS cache (k TEXT PRIMARY KEY, v TEXT, ts INTEGER);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, tid TEXT, artist TEXT, type TEXT, pos REAL, dur REAL);
CREATE INDEX IF NOT EXISTS ev_tid ON events(tid);
CREATE TABLE IF NOT EXISTS downloads (tid TEXT PRIMARY KEY, path TEXT, title TEXT, artist TEXT, album TEXT, ts INTEGER, meta TEXT);
CREATE TABLE IF NOT EXISTS yt_likes (vid TEXT PRIMARY KEY, meta TEXT, ts INTEGER);
`)

const q = {
  getKv: db.prepare('SELECT v FROM kv WHERE k=?'),
  setKv: db.prepare('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v'),
  getC: db.prepare('SELECT v,ts FROM cache WHERE k=?'),
  setC: db.prepare('INSERT INTO cache(k,v,ts) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, ts=excluded.ts'),
  addEv: db.prepare('INSERT INTO events(ts,tid,artist,type,pos,dur) VALUES(?,?,?,?,?,?)'),
  evAll: db.prepare('SELECT ts,tid,artist,type,pos,dur FROM events'),
  dlAll: db.prepare('SELECT * FROM downloads ORDER BY ts DESC'),
  dlGet: db.prepare('SELECT * FROM downloads WHERE tid=?'),
  dlSet: db.prepare('INSERT OR REPLACE INTO downloads(tid,path,title,artist,album,ts,meta) VALUES(?,?,?,?,?,?,?)'),
  dlDel: db.prepare('DELETE FROM downloads WHERE tid=?'),
}

const kv = (k, d = null) => { const r = q.getKv.get(k); return r ? JSON.parse(r.v) : d }
const setKv = (k, v) => { q.setKv.run(k, JSON.stringify(v)) }
const cget = k => { const r = q.getC.get(k); return r ? { v: JSON.parse(r.v), ts: r.ts } : null }
const cset = (k, v) => { q.setC.run(k, JSON.stringify(v), Date.now()) }

module.exports = {
  DIR, kv, setKv, cget, cset,
  addEvent: (tid, artist, type, pos, dur) => q.addEv.run(Date.now(), tid, artist || '', type, pos || 0, dur || 0),
  events: () => q.evAll.all(),
  downloads: () => q.dlAll.all(),
  download: tid => q.dlGet.get(tid),
  setDownload: (tid, p, t, a, al, meta) => q.dlSet.run(tid, p, t, a, al, Date.now(), JSON.stringify(meta || {})),
  delDownload: tid => q.dlDel.run(tid),
}

// IPC für Download + Empfehlungen (von index.js einzubinden: require('./ipc_download')(ipcMain, ctx))
// ctx = { lib, win: () => BrowserWindow, signals: () => Map, trackMap: () => Map }
const dl = require('./download')
const upload = require('./upload')
const cfg = require('./config')
const jf = require('./jellyfin')
const yt = require('./yt')
const reco = require('./reco')
const store = require('./store')

module.exports = function register(ipcMain, ctx) {
  const H = (n, fn) => ipcMain.handle(n, async (_e, ...a) => { try { return { ok: await fn(...a) } } catch (e) { return { err: e.message } } })
  H('dlEnqueue', t => dl.enqueue(t, ctx.lib.tracks))
  H('dlEnqueueMany', tracks => dl.enqueueMany(tracks, ctx.lib.tracks))   // Album/Playlist -> {queued, skipped}
  H('dlState', () => dl.state())
  H('dlSyncInfo', () => ({ backend: cfg.SYNC_BACKEND || 'lokal', configured: upload.configured() }))
  H('recoStats', async () => reco.historyStats((await jf.api(`/Users/${cfg.JELLYFIN_USERID}/Items?IncludeItemTypes=Audio&Recursive=true&Limit=5000&EnableUserData=true`)).Items))
  H('weekly', async () => {
    const seeds = (store.downloads().map(d => JSON.parse(d.meta || '{}')).filter(t => t.src === 'yt')).concat(ctx.ytLikes ? ctx.ytLikes() : [])
    return reco.weeklyDiscoveries(yt, seeds, t => dl.isDuplicate(t, ctx.lib.tracks), new Date().toISOString().slice(0, 10))
  })
  H('autoplayNext', recentIds => reco.autoplayNext(ctx.lib.tracks, recentIds, ctx.signals()))
  dl.onChange((tid, s) => { const w = ctx.win(); w && w.webContents.send('dl', tid, s) })
}

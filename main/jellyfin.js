// Jellyfin-Client (nur Main-Prozess, Token nie loggen)
const cfg = require('./config')

const HDR = () => ({ Authorization: `MediaBrowser Client="Tonwerk", Device="Linux", DeviceId="tonwerk-1", Version="1.0.0", Token="${cfg.JELLYFIN_TOKEN}"` })
const enabled = () => !!(cfg.JELLYFIN_URL && cfg.JELLYFIN_TOKEN && cfg.JELLYFIN_USERID)

// Basis-URL: LAN-Adresse bevorzugen (schnell), sonst öffentliche Adresse
const LAN = cfg.JELLYFIN_LAN
let baseCache = { url: '', ts: 0 }
async function baseUrl() {
  if (baseCache.url && Date.now() - baseCache.ts < 60000) return baseCache.url
  let url = cfg.JELLYFIN_URL
  if (LAN) { try { const r = await fetch(LAN + '/System/Info/Public', { signal: AbortSignal.timeout(1200) }); if (r.ok) url = LAN } catch { /* nicht im LAN */ } }
  baseCache = { url, ts: Date.now() }
  return url
}

const resetBase = () => { baseCache = { url: '', ts: 0 } }
const cleanUrl = u => { const x = new URL(/^https?:\/\//i.test(u) ? u : 'http://' + u); return x.origin + x.pathname.replace(/\/+$/, '') }
// Server prüfen (ohne Anmeldung)
async function probe(url) {
  const base = cleanUrl(url)
  const r = await fetch(base + '/System/Info/Public', { signal: AbortSignal.timeout(6000) }).catch(() => { throw new Error('Server nicht erreichbar') })
  if (!r.ok) throw new Error('Kein Jellyfin unter dieser Adresse (HTTP ' + r.status + ')')
  const j = await r.json().catch(() => null)
  if (!j || !j.ServerName) throw new Error('Kein Jellyfin unter dieser Adresse')
  return { url: base, name: j.ServerName, version: j.Version }
}
// Anmelden: Passwort wird nur für diese Anfrage gebraucht und nie gespeichert, gespeichert wird der Zugriffsschlüssel
async function login(url, user, pass) {
  const base = (await probe(url)).url
  const r = await fetch(base + '/Users/AuthenticateByName', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'MediaBrowser Client="Tonwerk", Device="Desktop", DeviceId="tonwerk-1", Version="1.0.0"' },
    body: JSON.stringify({ Username: user, Pw: pass }), signal: AbortSignal.timeout(10000),
  })
  if (r.status === 401) throw new Error('Benutzername oder Passwort falsch')
  if (!r.ok) throw new Error('Anmeldung fehlgeschlagen (HTTP ' + r.status + ')')
  const j = await r.json()
  return { url: base, token: j.AccessToken, userId: j.User && j.User.Id, user: j.User && j.User.Name }
}

async function api(path, opts = {}) {
  if (!enabled()) throw new Error('Jellyfin nicht konfiguriert')
  const r = await fetch((await baseUrl()) + path, { ...opts, headers: { ...HDR(), 'Content-Type': 'application/json', ...(opts.headers || {}) }, signal: AbortSignal.timeout(30000) })
  if (!r.ok) throw new Error(`Jellyfin ${r.status} ${path.split('?')[0]}`)
  const t = await r.text()
  return t ? JSON.parse(t) : null
}

const FIELDS = 'Genres,RunTimeTicks,ProductionYear,DateCreated,ParentId,AlbumId,ProviderIds,Path'
const U = () => `/Users/${cfg.JELLYFIN_USERID}`

function track(i) {
  return {
    id: 'jf:' + i.Id, src: 'jf', rawId: i.Id,
    title: i.Name, artist: (i.Artists && i.Artists.join(', ')) || i.AlbumArtist || '',
    albumArtist: i.AlbumArtist || '', album: i.Album || '', albumId: i.AlbumId || '',
    artistId: i.ArtistItems && i.ArtistItems[0] ? i.ArtistItems[0].Id : '',
    duration: Math.round((i.RunTimeTicks || 0) / 1e7), year: i.ProductionYear || 0,
    genres: i.Genres || [], track: i.IndexNumber || 0, disc: i.ParentIndexNumber || 1,
    plays: (i.UserData && i.UserData.PlayCount) || 0, fav: !!(i.UserData && i.UserData.IsFavorite),
    created: i.DateCreated || '', lastPlayed: (i.UserData && i.UserData.LastPlayedDate) || '', cover: i.AlbumId ? `jf:${i.AlbumId}` : `jf:${i.Id}`,
  }
}

async function allTracks() {
  const r = await api(`${U()}/Items?IncludeItemTypes=Audio&Recursive=true&Fields=${FIELDS}&SortBy=AlbumArtist,Album,ParentIndexNumber,IndexNumber&Limit=20000`)
  return r.Items.map(track)
}

async function albums() {
  const r = await api(`${U()}/Items?IncludeItemTypes=MusicAlbum&Recursive=true&Fields=Genres,ProductionYear,DateCreated&SortBy=AlbumArtist,ProductionYear&Limit=5000`)
  return r.Items.map(i => ({ id: 'jf:' + i.Id, rawId: i.Id, title: i.Name, artist: i.AlbumArtist || '', year: i.ProductionYear || 0, genres: i.Genres || [], created: i.DateCreated || '', lastPlayed: (i.UserData && i.UserData.LastPlayedDate) || '', cover: 'jf:' + i.Id }))
}

async function artists() {
  const r = await api(`/Artists/AlbumArtists?UserId=${cfg.JELLYFIN_USERID}&SortBy=SortName&Limit=5000`)
  return r.Items.map(i => ({ id: 'jf:' + i.Id, rawId: i.Id, name: i.Name, cover: 'jf:' + i.Id }))
}

async function albumTracks(id) {
  const r = await api(`${U()}/Items?ParentId=${id}&IncludeItemTypes=Audio&Fields=${FIELDS}&SortBy=ParentIndexNumber,IndexNumber`)
  return r.Items.map(track)
}

async function artistTracks(id) {
  const r = await api(`${U()}/Items?ArtistIds=${id}&IncludeItemTypes=Audio&Recursive=true&Fields=${FIELDS}&SortBy=Album,ParentIndexNumber,IndexNumber&Limit=2000`)
  return r.Items.map(track)
}

async function playlists() {
  const r = await api(`${U()}/Items?IncludeItemTypes=Playlist&Recursive=true&Fields=ChildCount`)
  return r.Items.map(i => ({ id: 'jf:' + i.Id, rawId: i.Id, title: i.Name, count: i.ChildCount || 0, cover: 'jf:' + i.Id }))
}

async function playlistTracks(id) {
  const r = await api(`/Playlists/${id}/Items?UserId=${cfg.JELLYFIN_USERID}&Fields=${FIELDS}`)
  return r.Items.map(i => ({ ...track(i), plItemId: i.PlaylistItemId }))
}

const post = (path, body) => api(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined })
async function playlistCreate(name, ids) {
  const r = await post('/Playlists', { Name: name, Ids: ids, UserId: cfg.JELLYFIN_USERID, MediaType: 'Audio' })
  return r.Id
}
const playlistAdd = (pl, ids) => post(`/Playlists/${pl}/Items?Ids=${ids.join(',')}&UserId=${cfg.JELLYFIN_USERID}`)
const playlistRemove = (pl, entryIds) => api(`/Playlists/${pl}/Items?EntryIds=${entryIds.join(',')}`, { method: 'DELETE' })
const playlistDelete = pl => api(`/Items/${pl}`, { method: 'DELETE' })
const playlistRename = (pl, name) => post(`/Items/${pl}`, { Name: name, Id: pl })

async function search(q, limit = 30) {
  const r = await api(`${U()}/Items?SearchTerm=${encodeURIComponent(q)}&IncludeItemTypes=Audio&Recursive=true&Fields=${FIELDS}&Limit=${limit}`)
  return r.Items.map(track)
}

async function searchAlbums(q) {
  const r = await api(`${U()}/Items?SearchTerm=${encodeURIComponent(q)}&IncludeItemTypes=MusicAlbum&Recursive=true&Limit=12`)
  return r.Items.map(i => ({ id: 'jf:' + i.Id, rawId: i.Id, title: i.Name, artist: i.AlbumArtist || '', year: i.ProductionYear || 0, cover: 'jf:' + i.Id }))
}

async function searchArtists(q) {
  const r = await api(`/Artists/AlbumArtists?UserId=${cfg.JELLYFIN_USERID}&SearchTerm=${encodeURIComponent(q)}&Limit=8`)
  return r.Items.map(i => ({ id: 'jf:' + i.Id, rawId: i.Id, name: i.Name, cover: 'jf:' + i.Id }))
}

async function artistInfo(id) {
  const [it, sim] = await Promise.all([
    api(`${U()}/Items/${id}`),
    api(`/Items/${id}/Similar?userId=${cfg.JELLYFIN_USERID}&limit=12`).catch(() => ({ Items: [] })),
  ])
  return {
    overview: (it.Overview || '').replace(/<[^>]+>/g, '').trim(), genres: it.Genres || [], hasImage: !!(it.ImageTags && it.ImageTags.Primary),
    similar: (sim.Items || []).filter(x => x.Type === 'MusicArtist').map(x => ({ id: 'jf:' + x.Id, rawId: x.Id, name: x.Name, cover: 'jf:' + x.Id })),
  }
}
const setFav = (id, on) => api(`${U()}/FavoriteItems/${id}`, { method: on ? 'POST' : 'DELETE' })
const scan = () => api('/Library/Refresh', { method: 'POST' })
const reportStart = id => api('/Sessions/Playing', { method: 'POST', body: JSON.stringify({ ItemId: id, CanSeek: true, PlayMethod: 'DirectStream' }) })
const reportStop = (id, ticks) => api('/Sessions/Playing/Stopped', { method: 'POST', body: JSON.stringify({ ItemId: id, PositionTicks: ticks }) })
const markPlayed = id => api(`${U()}/PlayedItems/${id}`, { method: 'POST' })

const streamUrl = id => `${cfg.JELLYFIN_URL}/Audio/${id}/universal?UserId=${cfg.JELLYFIN_USERID}&DeviceId=tonwerk-1&Container=opus,mp3,aac,flac&AudioCodec=opus&TranscodingContainer=ts&TranscodingProtocol=hls&MaxStreamingBitrate=320000&api_key=${cfg.JELLYFIN_TOKEN}`
const rawStreamUrl = async id => `${await baseUrl()}/Audio/${id}/stream?static=true&api_key=${cfg.JELLYFIN_TOKEN}`
const imageUrl = async (id, w = 400) => `${await baseUrl()}/Items/${id}/Images/Primary?maxWidth=${w}&quality=90&api_key=${cfg.JELLYFIN_TOKEN}`

async function libraryPaths() {
  const r = await api('/Library/VirtualFolders')
  return r.filter(v => v.CollectionType === 'music').flatMap(v => v.Locations)
}

module.exports = { probe, login, resetBase, playlistDelete, playlistCreate, playlistAdd, playlistRemove, playlistRename, artistInfo, baseUrl, enabled, api, allTracks, albums, artists, albumTracks, artistTracks, playlists, playlistTracks, search, searchAlbums, searchArtists, setFav, scan, reportStart, reportStop, markPlayed, streamUrl, rawStreamUrl, imageUrl, libraryPaths }

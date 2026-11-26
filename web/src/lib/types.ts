export interface Track {
  id: string; src: 'jf' | 'yt' | 'local' | 'plug'; rawId: string; plugin?: string; source?: string
  title: string; artist: string; albumArtist: string; album: string
  plItemId?: string; albumId?: string; albumBrowse?: string; artistId?: string
  duration: number; year: number; genres: string[]; track: number
  plays: number; fav: boolean; created?: string
  cover: string; coverUrl?: string; why?: string; inLib?: string
}
export interface Album { id: string; rawId: string; title: string; artist: string; year: number; cover: string; created?: string }
export interface Artist { id: string; rawId: string; name: string; cover: string }
export interface Playlist { id: string; rawId: string; title: string; count: number; cover: string; smart?: boolean }
export interface SmartCond { f: string; op: string; v: string | number | boolean }
export interface SmartRule { id: string; title: string; all: boolean; conds: SmartCond[]; sort: string; limit: number }
export interface Library { tracks: Track[]; albums: Album[]; artists: Artist[]; playlists: Playlist[] }
export interface Mix { id: string; title: string; sub: string; tracks: Track[]; famCount?: number; discCount?: number }
export interface Home { starter: boolean; playlists: Playlist[]; suggestions: (Playlist & { rule: SmartRule })[]; recent: Track[]; newest: Album[]; discoveries: Mix }
export interface SearchRes { tracks: Track[]; albums: Album[]; artists: Artist[]; yt: Track[] }
export interface DlState { status: string; pct?: number; error?: string; path?: string; dup?: string; label?: string; retry?: boolean; inJellyfin?: boolean }
export interface Lyrics { synced: { t: number; s: string }[]; plain: string }
export interface SpImport { id: string; phase: string; busy: boolean; download: boolean; msg: string; total: number; unique: number; lib: number; yt: number; queued: number; done: number; none: number; new: number
  favs: { total: number; done: number }; playlists: { name: string; total: number; inPl: number; yt: number; missing: number; none: number; plId: string }[]; unmatched: string[] }
export interface ArtistYt { name: string; monthlyListeners: string; views: string; subscribers: string
  songs: { t: Track; vid: string; inLib: boolean }[]; albums: { title: string; year: string; type: string; browseId: string; coverUrl: string }[] }
declare global { interface Window { tw: { call: <T = any>(n: string, ...a: any[]) => Promise<T>; on: (ch: string, f: (...a: any[]) => void) => () => void } } }

export interface PluginInfo { id: string; name: string; version: string; description: string; author: string; license: string; homepage: string; permissions: string[]
  settings: { key: string; label: string; type: 'text' | 'password' | 'toggle' | 'select'; options?: string[]; default?: unknown }[]; values: Record<string, unknown>
  enabled: boolean; running: boolean; needsApproval: boolean; theme: boolean; pages: { id: string; title: string; file: string }[]; source: string; error: string }
export interface PluginStage { token: string; manifest: { id: string; name: string; version: string; description: string; author: string; license: string; permissions: string[] }; sha256: string; origin: string; installedVersion: string; files: number }
export interface MarketEntry { id: string; name: string; version: string; description: string; author: string; permissions: string[]; download: string; sha256: string; registry: string; installed: string }

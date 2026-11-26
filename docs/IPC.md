# IPC Download und Empfehlungen (Agent B)

Einbinden in `main/index.js`: `require('./ipc_download')(ipcMain, { lib, win: () => win, signals: () => signals().sig, ytLikes })`
(ersetzt die Handler `dlEnqueue`, `dlState`). Antworten immer `{ok}` oder `{err}`.

| Kanal | Argumente | Ergebnis |
|---|---|---|
| `dlEnqueue` | Track (YouTube: `src:'yt'`, `rawId`) | `{ok:true}` oder `{ok:false, reason}` (Dublette, läuft bereits) |
| `dlEnqueueMany` | Track-Liste (Album/Playlist) | `{queued, skipped}` |
| `dlState` | – | `{ [trackId]: {status, pct, where, error, note, inJellyfin} }` |
| `dlSyncInfo` | – | `{backend:'pct'/'dir'/'rsync'/'lokal', configured}` |
| `recoStats` | – | `{total, played, plays, fav, enough}`, `enough=false` heißt: Historie zu klein, UI soll "Starter-Profil" zeigen |
| `weekly` | – | YouTube-Titel mit `why` ("Weil du … hörst") |
| `autoplayNext` | `recentIds[]` | ein Track oder null |

Event `dl` (Main -> Renderer): `(trackId, state)`.
`status` (UI-Vokabular): `wartet` | `läuft` | `fertig` | `Fehler` | `Dublette`. Feinphase in `phase`/`label`: `lädt` (pct 0-80) -> `konvertiert` (85) -> `hochgeladen` (92) -> `in Jellyfin` (100, fertig); `lokal` = fertig, aber nur lokal (label 'nur lokal').
Sonderfälle: phase `lokal` (kein Server erreichbar, Datei in ~/Musik/Tonwerk, UI: "nur lokal"), `Fehler` (`error`), `Dublette` (`dup`: Bibliothek/Download).
`where`: `server` oder `lokal`. Bei `state.notify` ist der Download fertig (Benachrichtigung).

## Funktionen in reco.js
`historySignals(items)` (Jellyfin-Items mit UserData: Playcount log, Favorit +3, Zeitverfall 45 Tage), `mergeSignals`, `historyStats`,
`weeklyDiscoveries(yt, seeds, isDup, day)`, `autoplayNext(tracks, recentIds, signals)`, plus bestehend `dailyMixes`, `rank`, `why`.
Skips < 30 s negativ: über `store.addEvent(...,'skip')` und `signalsFrom` (bestehend).

## Upload-Konfiguration (~/.config/tonwerk/.env)
`TONWERK_SYNC_BACKEND=pct|dir|rsync`, `TONWERK_SYNC_HOST`, `TONWERK_SYNC_KEY`, `TONWERK_SYNC_REMOTE_DIR`, `TONWERK_SYNC_DIR` (dir), `TONWERK_SYNC_TARGET` (rsync).

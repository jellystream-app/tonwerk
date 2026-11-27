# Tonwerk

Desktop-Musikplayer für Linux (Electron, React). Spielt deine Jellyfin-Bibliothek und YouTube Music in einer Oberfläche, mit Playlists, Smart-Playlists, Songtexten, Equalizer, Spotify-Import und Plugins.

Tonwerk ist ein Client. Es bringt keine Musik mit. Du brauchst einen eigenen [Jellyfin](https://jellyfin.org)-Server für die Bibliothek. YouTube-Suche und -Wiedergabe funktionieren ohne Konto.

## Funktionen

- Bibliothek aus Jellyfin: Alben, Künstler, Playlists, Favoriten, Wiedergabeverlauf
- YouTube Music: Suche, Wiedergabe, Künstlerseiten mit Hörerzahlen und Aufrufzahlen
- Playlists, die Jellyfin- und YouTube-Titel mischen, in der Reihenfolge, die du festlegst
- Smart-Playlists aus Regeln (zum Beispiel „Favoriten, die ich 90 Tage nicht gehört habe“), mit Cover aus den Titeln oder eigenem Bild
- Import von Spotify-Playlists und Lieblingssongs (CSV von Exportify oder der offizielle Datenexport)
- Warteschlange mit Drag and Drop, Überblenden, Gapless-Vorladen, 10-Band-Equalizer, Tempo, Einschlaf-Timer
- Songtexte, auch synchronisiert, Vollbild-Player
- Discord-Status „Hört …“ mit Titel, Künstler, Cover und Zeitleiste (aus, bis du ihn einschaltest)
- Kommandopalette (Strg+K), Rechtsklick-Menüs, Mehrfachauswahl
- Looks: Aurora, Graphit, OLED, Hell, Akzentfarbe aus dem Cover
- Plugins mit eigenen Seiten, Songtext- und Musikquellen, Ereignissen und Themes ([Anleitung](docs/PLUGINS.md), [Marktplatz](docs/MARKETPLACE.md))

## Installieren

Voraussetzungen: Node.js 22 oder neuer, Python 3, `ffmpeg`, `yt-dlp`.

```
pip install ytmusicapi mutagen
npm install
npm --prefix web install
npm run web:build
npm start
```

AppImage bauen: `npm run dist` (Ergebnis in `dist/`).

Beim ersten Start führt ein Assistent durch drei Schritte: Server, Anmeldung, Speicherziel. Das Passwort wird nicht gespeichert, nur der Zugriffsschlüssel von Jellyfin.

## Release und Autoupdate

Die AppImage-Version prüft 10 Sekunden nach dem Start und danach alle 4 Stunden bei den GitHub-Releases von `jellystream-app/tonwerk`, ob es eine neuere Version gibt (abschaltbar unter Einstellungen → System). Eine neue Version lädt sie im Hintergrund. Installiert wird erst, wenn du im Hinweis „Jetzt neu starten und installieren“ wählst. Das Update ersetzt die AppImage-Datei, sie muss also beschreibbar sein. Aus dem Quellcode (`npm start`) ist der Autoupdate aus.

Neue Version veröffentlichen:

```
npm test
npm version 0.2.0 --no-git-tag-version      # Version ohne "v"
npm run dist                                    # dist/Tonwerk-0.2.0.AppImage + dist/latest-linux.yml
git commit -am "Version 0.2.0" && git push origin HEAD:main
```

Dann auf GitHub ein Release mit Tag `v0.2.0` (nicht Entwurf, nicht Vorabversion) auf diesem Commit anlegen und genau diese zwei Dateien hochladen: `Tonwerk-0.2.0.AppImage` und `latest-linux.yml`. Ohne `latest-linux.yml` findet der Updater nichts. Die Version im Tag muss zur Version in `package.json` passen.

## Downloads

Tonwerk kann YouTube-Titel herunterladen (nur Audio, mit `yt-dlp`), mit Tags und Cover versehen und in deine Bibliothek legen. Speicherziele:

| Ziel | Beschreibung |
|---|---|
| Lokaler Musikordner | Standard `~/Musik/Tonwerk` |
| Ordner | beliebiger Ordner, zum Beispiel ein eingebundener Server |
| Server per SSH | Datei wird per SSH auf einen Server geschrieben |
| rsync | über die Datei `.env`, siehe unten |

Danach stößt Tonwerk einen Jellyfin-Scan an und prüft, ob der Titel angekommen ist.

**Rechtlicher Hinweis:** Lade nur Material herunter, zu dem du berechtigt bist (eigene Aufnahmen, freie Lizenzen, erlaubte Nutzung). Das Herunterladen von Inhalten kann gegen die Nutzungsbedingungen von YouTube und gegen das Urheberrecht deines Landes verstoßen. Die Verantwortung liegt bei dir. Die Download-Funktion lässt sich unter Einstellungen → Downloads auf „Keine Downloads“ stellen.

## Konfiguration

Alles lässt sich in der Oberfläche einstellen. Zusätzlich liest Tonwerk die Datei `~/.config/tonwerk/.env` (Rechte `600`):

| Variable | Bedeutung |
|---|---|
| `JELLYFIN_URL`, `JELLYFIN_TOKEN`, `JELLYFIN_USERID` | Zugang zu Jellyfin (setzt der Assistent) |
| `TONWERK_SYNC_BACKEND` | `local`, `dir`, `ssh`, `rsync` oder leer |
| `TONWERK_MUSIC_DIR` | Ordner für `local` |
| `TONWERK_SYNC_DIR` | Ordner für `dir` |
| `TONWERK_SYNC_HOST`, `TONWERK_SYNC_KEY`, `TONWERK_SYNC_REMOTE_DIR` | für `ssh` |
| `TONWERK_SYNC_TARGET` | für `rsync`, zum Beispiel `nutzer@host:/pfad/` |
| `TONWERK_JF_LAN` | schnelle Adresse im Heimnetz, falls vorhanden |
| `TONWERK_YT_COOKIES` | Browser für YouTube-Likes, zum Beispiel `firefox` |
| `TONWERK_YTDLP` | Pfad zu `yt-dlp`, falls nicht im `PATH` |
| `TONWERK_DATA` | anderer Datenordner statt `~/.config/tonwerk` |

Prozess-Umgebungsvariablen haben Vorrang vor der Datei.

## Discord-Status

Unter **Einstellungen → Discord** schaltest du ein, dass dein aktueller Titel in Discord erscheint („Hört …“ mit Zeitleiste). Der Status ist standardmäßig **aus**.

Du brauchst eine eigene **Application-ID**: Im [Discord Developer Portal](https://discord.com/developers/applications) eine Anwendung anlegen. Ihr Name erscheint in der Anzeige, zum Beispiel „Tonwerk“. Die ID (17 bis 20 Ziffern) trägst du in Tonwerk ein. Zum Testen am besten ein zweites Konto oder einen privaten Server verwenden.

- **Was Discord erfährt:** Titel, Künstler, Album, die Zeitleiste und ein Cover. Das ist für deine Freunde und Server-Mitglieder je nach deinen Datenschutz-Einstellungen in Discord sichtbar.
- **Cover:** Discord lädt Bilder selbst und braucht dafür öffentlich erreichbare Adressen. Dein Jellyfin-Server ist das in der Regel nicht, und seine Adressen enthalten einen Zugangsschlüssel, der **nie** an Discord geht. Tonwerk sucht stattdessen zu jedem Titel ein Cover bei iTunes und YouTube Music, beide gleichzeitig, der schnellere gültige Treffer gewinnt. Titel und Künstler müssen dabei übereinstimmen, sonst bleibt das Cover leer. Das Ergebnis wird gemerkt.
- **Pause:** Ein pausierter Titel bleibt 15 Sekunden sichtbar, danach verschwindet der Status.
- **Linux:** Tonwerk sucht den Socket von Discord im Laufzeitordner, bei Flatpak und Snap im jeweiligen Unterordner. Mit `TONWERK_DISCORD_IPC_DIR` lässt sich ein anderer Ordner angeben.

## Updates und Fehlerberichte

- **Updates:** Unter **Einstellungen → System** prüft Tonwerk, ob bei GitHub eine neuere Version veröffentlicht ist, und zeigt es an. Es lädt nichts herunter und installiert nichts, der Knopf „Öffnen“ führt nur auf die Release-Seite dieses Projekts. Beim Start wird einmal geprüft, jede neue Version wird nur einmal gemeldet. Abschaltbar. Dabei geht eine Anfrage an `api.github.com`, ohne persönliche Angaben außer der üblichen Verbindung.
- **Diagnose:** Der Knopf **Erstellen** sammelt Version, System, vorhandene Werkzeuge (`yt-dlp`, `ffmpeg`, Python-Pakete), Plugins mit Berechtigungen und die letzten Zeilen des Programmprotokolls. Adressen, Rechner- und Benutzernamen, Pfade, Konten, IP-Adressen, Schlüssel und Kennungen werden entfernt. Titel- und Playlist-Namen kann Tonwerk in Meldungen nicht zuverlässig erkennen, **lies den Bericht deshalb vor dem Absenden durch**. Er wird nirgends hin gesendet, du kopierst ihn selbst.

## Plugins

Plugins laufen abgeschottet und bekommen nur Rechte, die du bei der Installation bestätigst. Wie man eigene schreibt, steht in [docs/PLUGINS.md](docs/PLUGINS.md). Beispiele liegen in `examples/plugins/`.

## Entwicklung

```
npm --prefix web run dev                      # Oberfläche mit HMR, dazu TONWERK_DEV=http://localhost:5173 npm start
node scripts/twplugin.js new <id>             # Plugin-Gerüst
npm test                                      # Tests für Plugin-Sicherheit und Spotify-Abgleich
```

`scripts/cdp.mjs` ist eine Hilfe zum Prüfen der laufenden App über den Debug-Port (`electron . --remote-debugging-port=9333`).

## Datenschutz

Tonwerk sendet nichts an den Entwickler und enthält keine Telemetrie. Es spricht mit deinem Jellyfin-Server, mit YouTube Music und den Google-Servern dahinter (Suche, Wiedergabe, Künstlerseiten, Bilder; über `ytmusicapi` und `yt-dlp`) und mit `lrclib.net` für Songtexte, jeweils nur, wenn du die Funktion nutzt. Schaltest du den Discord-Status ein, spricht Tonwerk außerdem mit dem lokalen Discord-Programm und fragt `itunes.apple.com` und YouTube Music nach Covern (dabei gehen Titel und Künstler an diese Dienste). Plugins können zusätzlich zu den Hosts sprechen, die du bei der Installation bestätigst.

## Lizenz

MIT, siehe [LICENSE](LICENSE). Tonwerk ruft `yt-dlp` (Unlicense), `ytmusicapi` (MIT) und `mutagen` (GPL-2.0 oder neuer) als eigene Programme beziehungsweise Python-Pakete auf und liefert sie nicht mit.

Tonwerk ist nicht mit Spotify, YouTube, Google oder Jellyfin verbunden.

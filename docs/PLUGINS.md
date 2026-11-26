# Plugins für Tonwerk

Ein Plugin ist ein kleiner Ordner mit einer `plugin.json` und einer JavaScript- oder CSS-Datei. Es gibt drei Arten:

| Art | Datei | Kann |
|---|---|---|
| Skript | `main.js` | auf Ereignisse reagieren, Songtexte liefern, eigene Musikquellen anbieten |
| Theme | `theme.css` | Farben und Aussehen ändern. Kein Skript, keine Berechtigungen |
| beides | beide | ein Theme mit Skript |

Plugin-API-Version: **1**.

## Schnellstart

```
node scripts/twplugin.js new mein-plugin     # legt Ordner mit plugin.json und main.js an
node scripts/twplugin.js check mein-plugin   # prüft das Manifest
node scripts/twplugin.js pack mein-plugin    # erzeugt mein-plugin-0.1.0.twplugin
```

Danach in Tonwerk: **Plugins → Aus Datei installieren**. Tonwerk zeigt Name, Prüfsumme und die angeforderten Berechtigungen. Erst nach deiner Bestätigung wird installiert.

Drei fertige Beispiele liegen in `examples/plugins/`:

- `now-playing-log`: Ereignisse (`events`)
- `lrclib-lyrics`: Songtext-Quelle mit Netzwerkzugriff (`lyrics`, `network:lrclib.net`)
- `flat-contrast`: Theme

## plugin.json

```json
{
  "id": "mein-plugin",
  "name": "Mein Plugin",
  "version": "1.0.0",
  "api": 1,
  "description": "Kurze Beschreibung",
  "author": "Name",
  "license": "MIT",
  "homepage": "https://example.org/mein-plugin",
  "main": "main.js",
  "theme": "theme.css",
  "permissions": ["events", "network:example.org"],
  "settings": [
    { "key": "apiKey", "label": "API-Schlüssel", "type": "password" }
  ]
}
```

| Feld | Pflicht | Regeln |
|---|---|---|
| `id` | ja | Kleinbuchstaben, Ziffern, Bindestriche, 3 bis 40 Zeichen, beginnt und endet mit Buchstabe oder Ziffer |
| `name` | ja | bis 60 Zeichen |
| `version` | ja | `1.2.3` |
| `api` | ja | muss `1` sein |
| `main` / `theme` | mindestens eins | relativer Pfad ohne `..`, Endung `.js` bzw. `.css` |
| `permissions` | nein | siehe unten |
| `settings` | nein | Felder, die Tonwerk dem Benutzer auf der Plugin-Seite anzeigt |

Einstellungs-Typen: `text`, `password`, `toggle`, `select` (mit `"options": ["a", "b"]`). Jede Einstellung hat `key`, `label` und optional `default`.

## Berechtigungen

Ein Plugin kann nur, was der Benutzer bei der Installation bestätigt hat.

| Berechtigung | Erlaubt |
|---|---|
| `events` | `tw.on(...)`: Plugin erfährt, was gehört, übersprungen und favorisiert wird |
| `lyrics` | `tw.lyrics(...)`: Plugin liefert Songtexte |
| `source` | `tw.source(...)`: Plugin liefert eigene Suchergebnisse und Audio-Streams |
| `network:<host>` | `tw.fetch(...)` zu diesem Host und seinen Subdomains |

`<host>` ist ein Domainname wie `lrclib.net`. IP-Adressen, Platzhalter (`*.com`) und Namen ohne Endung (`localhost`) werden abgelehnt.

## Wie ein Plugin läuft

Jedes Skript-Plugin läuft in einem eigenen unsichtbaren Fenster mit eigener Browser-Session:

- kein `require`, kein `process`, kein Dateizugriff, kein Programmstart
- `fetch`, `XMLHttpRequest`, `WebSocket`, Bilder und Skripte von außen sind blockiert
- Netzwerk geht nur über `tw.fetch` und nur zu den bestätigten Hosts
- `eval` und nachgeladene Skripte sind blockiert
- nach einem Absturz startet Tonwerk das Plugin bis zu dreimal neu

Das Plugin sieht ausschließlich das globale Objekt `tw`.

## API

### `tw.on(ereignis, funktion)`

Berechtigung: `events`.

```js
tw.on('track:start', ({ track }) => { /* ein Titel beginnt */ })
tw.on('track:end',   ({ track, played, duration, completed }) => { /* played in Sekunden */ })
tw.on('favorite',    ({ track, on }) => { /* on = true: hinzugefügt, false: entfernt */ })
```

`track` enthält: `id`, `title`, `artist`, `album`, `albumArtist`, `duration` (Sekunden), `year`, `src` (`jf`, `yt` oder `plug`).

`track:end` kommt beim Überspringen (`completed: false`) und beim vollständigen Hören (`completed: true`).

### `tw.fetch(url, optionen)`

Berechtigung: `network:<host>`. Gibt `{ status, headers, body }` zurück. `body` ist Text (UTF-8), `headers` enthält `content-type`.

```js
const r = await tw.fetch('https://lrclib.net/api/get?track_name=Titel&artist_name=Band')
const daten = JSON.parse(r.body)
```

Optionen: `method` (`GET`, `POST`, `PUT`, `DELETE`, `PATCH`, `HEAD`), `headers`, `body` (Text).

Regeln, die Tonwerk erzwingt:

- nur `https`
- keine IP-Adressen, keine Adressen mit Benutzername oder Passwort
- Host muss freigegeben sein. `example.com` erlaubt auch `api.example.com`, aber nicht `notexample.com`
- zeigt ein freigegebener Name auf eine interne Adresse (Heimnetz, `127.0.0.1`), wird die Anfrage abgelehnt
- Weiterleitungen werden einzeln geprüft (höchstens 3)
- Antwort höchstens 5 MB, Zeitlimit 15 Sekunden
- die Header `Host`, `Cookie`, `Origin`, `Referer` und `Content-Length` werden entfernt

Bei einem Verstoß wirft `tw.fetch` einen Fehler mit Klartext-Meldung. Sie steht auch im Protokoll des Plugins.

### `tw.lyrics(funktion)`

Berechtigung: `lyrics`. Tonwerk fragt alle Songtext-Plugins nacheinander, bevor es den eingebauten Dienst nutzt. Der erste Treffer gewinnt.

```js
tw.lyrics(async track => {
  // ...
  return { synced: [{ t: 7.1, s: 'Zeile' }], plain: 'Ganzer Text' }
  // oder: return null   (nichts gefunden, nächste Quelle)
})
```

`synced`: Zeilen mit Zeit `t` in Sekunden und Text `s`. `plain`: Text ohne Zeiten. Zeitlimit 10 Sekunden.

### `tw.source({ label, search, resolve })`

Berechtigung: `source`. Fügt eine Musikquelle hinzu. Ihre Treffer erscheinen in der Suche neben YouTube und lassen sich abspielen.

```js
tw.source({
  label: 'Meine Quelle',
  async search(q) {
    return [{ id: 'abc', title: 'Titel', artist: 'Band', album: 'Album', duration: 215, year: 2020, coverUrl: 'https://…/cover.jpg' }]
  },
  async resolve(id) {
    return 'https://…/stream.mp3'          // oder { url: '…' }
  },
})
```

`search` liefert höchstens 25 Treffer (Zeitlimit 9 Sekunden). `coverUrl` muss `https` sein. `resolve` liefert die Adresse des Audio-Streams (Zeitlimit 15 Sekunden). Tonwerk lädt sie selbst und prüft sie wie `tw.fetch`: Der Host muss über `network:<host>` freigegeben sein.

Plugin-Titel lassen sich abspielen, favorisieren und in Playlists legen, die YouTube-Titel annehmen. Herunterladen kann Tonwerk sie nicht.

### `tw.settings`

```js
const einstellungen = tw.settings.get()          // { apiKey: '…', ... } mit Standardwerten
tw.settings.onChange(neu => { /* Benutzer hat etwas geändert */ })
```

### `tw.log(...)`

Schreibt ins Protokoll des Plugins (Plugin-Seite → Details → Protokoll). Die letzten 200 Einträge bleiben erhalten. Fehler und `console.error` erscheinen dort ebenfalls.

## Themes

`theme.css` überschreibt die Variablen der Oberfläche:

```css
:root {
  --bg: #000;        /* Hintergrund */
  --panel: #0a0a0a;  /* Flächen */
  --card: #121212;   /* Karten */
  --hover: #1c1c1c;
  --active: #262626;
  --line: #ffffff40;
  --text: #fff;
  --sub: #d0d0d0;    /* zweite Textfarbe */
  --dim: #a0a0a0;
}
```

Erlaubt ist gewöhnliches CSS. Abgelehnt werden `@import`, `@font-face`, `javascript:`, die Funktionen `image()`, `image-set()`, `cross-fade()`, `src()` und jedes `url(...)`, das nicht mit `data:image/…` beginnt. Das Theme darf also nichts von außen nachladen. Die Prüfung läuft auch gegen Verschleierung durch Kommentare und CSS-Escapes. `:root` wird beim Laden so angehoben, dass es die eingebauten Looks überschreibt.

## Paket

Eine `.twplugin`-Datei ist ein gzip-komprimiertes JSON mit Manifest und Dateien. Erzeugt wird sie mit `twplugin.js pack`.

Grenzen: eine Datei höchstens 1 MB, alles zusammen höchstens 3 MB. Erlaubte Endungen: `.js`, `.css`, `.json`, `.md`, `.txt`, `.svg`. Pfade mit `..` oder absolute Pfade werden abgelehnt.

## Veröffentlichen

Siehe [MARKETPLACE.md](MARKETPLACE.md).

## Sicherheit

Tonwerk schützt dich vor einem Plugin, das nur das tut, was `tw` erlaubt. Was ein Plugin mit den Berechtigungen anrichten kann, bleibt trotzdem deine Entscheidung:

- `events` verrät dem Plugin, was du hörst. Mit `network:` kann es das weitersenden.
- `network:` gibt es nie ohne Grund. Prüfe, ob die Hosts zum Zweck des Plugins passen.
- Installiere nur Plugins, denen du vertraust. Der Quellcode ist lesbar, die `.twplugin`-Datei kannst du mit `twplugin.js check` und jedem Texteditor (nach dem Entpacken) ansehen.

Sicherheitslücken in Tonwerk melde bitte nicht öffentlich, sondern wie in `SECURITY.md` beschrieben.

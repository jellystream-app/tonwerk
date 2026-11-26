# Marktplatz

Der Marktplatz ist eine JSON-Datei, die irgendwo über `https` erreichbar ist, zum Beispiel auf GitHub Pages. Tonwerk liest sie, zeigt die Einträge an und installiert ein Plugin erst, wenn der Benutzer die Berechtigungen bestätigt hat.

Es gibt **keinen** eingebauten Marktplatz-Server und keine voreingetragene Quelle. Wer eine Quelle betreibt, entscheidet selbst, was darin steht. Benutzer tragen Quellen unter **Plugins → Quellen** ein.

## Index

```json
{
  "version": 1,
  "plugins": [
    {
      "id": "lrclib-lyrics",
      "name": "LRCLIB Songtexte",
      "version": "1.0.0",
      "description": "Holt synchronisierte Songtexte von lrclib.net.",
      "author": "Tonwerk",
      "permissions": ["lyrics", "network:lrclib.net"],
      "download": "lrclib-lyrics-1.0.0.twplugin",
      "sha256": "…64 Hex-Zeichen…"
    }
  ]
}
```

| Feld | Pflicht | Hinweis |
|---|---|---|
| `id` | ja | muss zur `id` im Paket passen |
| `name`, `version` | ja | |
| `download` | ja | `https`, absolut oder relativ zur Index-Datei |
| `sha256` | ja | Prüfsumme der `.twplugin`-Datei |
| `description`, `author` | nein | |
| `permissions` | nein | nur Anzeige. Maßgeblich sind die Berechtigungen im Paket |

Einträge ohne gültige `id`, `name`, `download` (https) oder `sha256` ignoriert Tonwerk.

## Was Tonwerk beim Installieren prüft

1. Die Prüfsumme der heruntergeladenen Datei muss zum Index passen. Sonst Abbruch ohne Installation.
2. Die `id` im Paket muss zum Index-Eintrag passen.
3. Manifest, Dateinamen, Größen und Theme-CSS werden geprüft (siehe [PLUGINS.md](PLUGINS.md)).
4. Der Benutzer sieht Name, Version, Herkunft, Prüfsumme und alle Berechtigungen und muss bestätigen.

Die Prüfsumme schützt vor Beschädigung und vor einer Änderung der Datei auf dem Server, **nicht** vor einem Index-Betreiber, der selbst Schadcode einträgt. Dafür gibt es die Bestätigung.

## Index erzeugen

```
node scripts/twplugin.js index ordner-mit-twplugin-dateien https://example.org/plugins/
```

Das Kommando liest jede `.twplugin`-Datei im Ordner, prüft sie und schreibt `index.json` mit den richtigen Prüfsummen. Der zweite Parameter ist die Adresse, unter der die Pakete später liegen. Den Ordner mit `index.json` und den Paketen lädst du auf einen beliebigen https-Webspace.

## Zum Ausprobieren

Entwickler können eine Quelle ohne Eintrag in den Einstellungen setzen:

```
TONWERK_REGISTRY=https://example.org/plugins/index.json
```

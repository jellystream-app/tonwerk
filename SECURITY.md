# Sicherheit

## Lücke melden

Bitte nicht als öffentliches Issue. Nutze auf GitHub **Security → Report a vulnerability** (privater Bericht). Beschreibe, was passiert, wie man es nachstellt und welche Version betroffen ist.

## Was Tonwerk schützt

- **Plugins:** laufen in einem eigenen Fenster ohne Node-Zugriff, ohne Dateizugriff, mit blockiertem Netzwerk. Netzwerk gibt es nur über `tw.fetch` zu bestätigten Hosts, nur per https, nie zu IP-Adressen oder internen Adressen.
- **Pakete:** werden vor der Installation geprüft (Manifest, Dateinamen, Größen, Theme-CSS). Marktplatz-Downloads müssen zur Prüfsumme im Index passen.
- **Zugangsdaten:** Das Jellyfin-Passwort wird nur für die Anmeldung gebraucht und nicht gespeichert. Die Konfigurationsdatei hat die Rechte `600`.

## Was nicht geschützt ist

- Ein Plugin mit `events` und `network:` kann weitergeben, was du hörst. Bestätige nur, was zum Zweck passt.
- Der Index eines Marktplatzes kann Plugins mit Absicht anbieten, die mehr verlangen als nötig. Die Bestätigung beim Installieren ist die Schutzstufe.
- Der SSH-Upload vertraut beim ersten Verbindungsaufbau dem Fingerabdruck des Servers (`StrictHostKeyChecking=accept-new`).

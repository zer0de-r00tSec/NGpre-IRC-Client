# App

Die Programme für Windows, Linux und macOS baut GitHub: unter
[Actions > App bauen](https://github.com/zer0de-r00tSec/NGpre-IRC-Client/actions/workflows/app.yml) den neuesten Lauf öffnen
und unten bei **Artifacts** laden (dafür musst du bei GitHub angemeldet sein). Sie sind nicht signiert, deshalb warnen
Windows und macOS beim ersten Start.

## Anmelden

Trage Adresse, Port (7697) und Passwort ein. Beim ersten Mal zeigt die App den Fingerabdruck des Zertifikats. Vergleiche
ihn mit dem Log des Containers. Danach warnt die App, wenn er sich ändert.

**30 Tage angemeldet bleiben** speichert die Anmeldung im Schlüsselbund des Systems. Unter Linux braucht das zum Beispiel
GNOME Keyring oder KWallet. Abmelden geht jederzeit im Menü **NGpre**, auch für alle Geräte. IRC bleibt dabei verbunden.

## Bedienen

| Taste | |
|---|---|
| Tab | Nick, Channel oder Befehl vervollständigen |
| Pfeil hoch/runter | Zuletzt Gesendetes |
| Bild hoch/runter | Im Verlauf blättern, mit Strg das Fenster wechseln |
| Strg+F, Strg+S | Suchen, Netze |

Ein Klick auf einen Menübefehl schreibt ihn in die Textzeile, gesendet wird erst mit Enter.

![Rechtsklick auf einen Nick](images/rechtsklick.png)

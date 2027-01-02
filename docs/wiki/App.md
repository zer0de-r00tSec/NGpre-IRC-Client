# Client (App)

Die App ist das Fenster, in dem du schreibst. Sie läuft auf deinem PC und braucht einen laufenden Server:
[Docker Compose](Docker) oder [Unraid](Unraid).

Lade die Datei für dein System unter [Releases](https://github.com/zer0de-r00tSec/NGpre-IRC-Client/releases/latest). Installieren musst du nichts, du startest sie direkt:

| System | Datei | Starten |
|---|---|---|
| Linux | `NGpre-IRC-…-linux-x86_64.AppImage` | Einmal ausführbar machen (`chmod +x`), dann doppelklicken |
| Windows | `NGpre-IRC-…-win-x64-portable.exe` | Doppelklicken. Warnt Windows, auf **Weitere Informationen > Trotzdem ausführen** |
| macOS | `NGpre-IRC-…-mac-arm64.dmg` (Apple-Chip) oder `-mac-x64.dmg` (Intel) | Öffnen und die App herausziehen. Blockt macOS sie, **Systemeinstellungen > Datenschutz & Sicherheit > Dennoch öffnen** |
| Android | `NGpre-IRC-…-android.apk` | Siehe [Handy](Handy) |

Die Warnungen kommen, weil die Programme nicht bei Microsoft und Apple angemeldet sind. `SHA256SUMS.txt` enthält die Prüfsummen.

**Linux mit Eintrag im Startmenü:** Lege das AppImage in einen Ordner und starte dort die
[install.sh](https://github.com/zer0de-r00tSec/NGpre-IRC-Client/blob/main/app/install.sh), ohne sudo davor:

```sh
wget https://raw.githubusercontent.com/zer0de-r00tSec/NGpre-IRC-Client/main/app/install.sh
bash install.sh
```

Die App landet in `/opt/ngpre-irc` und im Startmenü unter Internet. Zum Aktualisieren legst du das neue AppImage dazu und
startest das Skript noch einmal. `bash install.sh --remove` entfernt alles wieder, deine Einstellungen bleiben.

## Anmelden

Trage die Adresse des Servers, Port 7697 und das Passwort aus seinem Log ein. Beim ersten Mal zeigt die App den Fingerabdruck des Zertifikats. Vergleiche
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

Ein Rechtsklick-Befehl wird sofort ausgeführt, ebenso Hilfe und Module. Fehlt noch etwas (`<...>`), landet er in der
Textzeile und die Stelle ist markiert. Befehle aus der Menüleiste stehen erst in der Textzeile, gesendet wird mit Enter.

Ein Channel mit neuen Nachrichten wird fett, bei einer Erwähnung farbig. Wie viele es sind, zeigt die App nur auf Wunsch:
für alle unter **Ansicht > Ungelesene zählen**, für ein einzelnes Fenster per Rechtsklick darauf in der Liste.

![Rechtsklick auf einen Nick](images/rechtsklick.png)

## Aussehen

Unter **Einstellungen > Allgemein** stehen Schriftart, Laganzeige, Nickliste, Channelmodi und der eigene Nick. **Farben, Schrift
und Hintergrund** ändert jede Farbe per Klick in die Vorschau, mit allen IRC-Farben als Palette, und setzt ein Hintergrundbild: ganz zeigen, füllen, strecken oder kacheln, dazu
Größe und Position. Der Stil gilt für das Gerät und lässt sich als `.ngpre-stil` exportieren und importieren.

Jede Gruppe hat ihre eigene Farbe: Uhrzeit, Nicks, Nachrichten, Notice, Ansagen (Notice an den ganzen Channel), jedes Ereignis
wie Betreten oder Kick, Links und fünf Arten von Linien. Was du nicht änderst, folgt den Grundfarben. Die Nickliste färbt
Nicks nach ihrem Status und zieht bei Op oder Voice sofort nach, das lässt sich abschalten.

## Aus anderem Client übernehmen

**NGpre > Aus anderem Client übernehmen** holt Netze, Channels, Nicks, Passwörter und FiSH-Schlüssel aus ZoiteChat, HexChat,
XChat, mIRC, irssi und WeeChat. Die App findet die üblichen Ordner selbst und zeigt vorher, was kommt. Server ohne TLS stellt sie
auf TLS um. Nicht lesbar sind Passwörter aus mIRC ab 7.33, aus dem Schlüsselbund und aus WeeChat mit Passphrase, die App sagt
es dann beim jeweiligen Netz. Befehle beim Verbinden kommen nur mit, wenn sie hier laufen und kein Passwort enthalten.

## Spotify

Läuft Spotify auf dem Rechner, an dem du sitzt, erscheint oben rechts ein kleiner Player. Beim Darüberfahren zeigt er Cover
und Album; das Cover lädt die App von Spotify. `/np` schreibt den Titel in den Chat, `/play`, `/pause`, `/skip` und `/prev`
steuern. Die Ansage baust du dir in den Einstellungen selbst, zum Beispiel `/me hört {titel}[ von {interpret}]`. Unter Windows
gibt es kein Cover und kein Album. Findet die App Spotify nicht, steht der Grund beim Darüberfahren, und in den Einstellungen
wählst du eine andere Quelle.

## Systeminfo

`/sysinfo` schreibt Prozessor, Speicher, Grafik und mehr in den Chat, `/sysinfo -e` zeigt es nur dir. Was drinsteht, wie es
aussieht und ob es um deinen Rechner oder den Docker-Server geht, stellst du unter **Einstellungen > Systeminfo** ein. Rechnername,
Adressen und Seriennummern sind nie dabei.

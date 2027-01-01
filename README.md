# NGpre-IRC-Client

Ein IRC-Client auf Basis von [ZoiteChat](https://github.com/ZoiteChat/zoitechat) (HexChat-Nachfolger), der dauerhaft
in Docker läuft. Verbindung, Verlauf, FiSH und Skripte bleiben online, auch wenn die App geschlossen ist.

**Stand:** Docker-Kern, Desktop-App und die nach Bots sortierten Befehlsmenüs laufen.

```
Desktop-App  --TLS 1.3-->  Docker (Gateway + ZoiteChat-Kern)  --TLS-->  BNC / IRC-Server
```

## Starten

```sh
git clone https://github.com/zer0de-r00tSec/NGpre-IRC-Client.git
cd NGpre-IRC-Client
mkdir -p data keys
docker compose up -d --build
docker compose logs        # Erstes Passwort und Fingerabdruck des Zertifikats
```

Läuft dein Benutzer nicht mit der ID 1000, lege vorher eine `.env` mit `PUID=` und `PGID=` an (Werte: `id -u`, `id -g`).

Voreingestellt ist `irc.ngp.re:+6697` mit `#NGPre.Talk`. Alles andere stellt jeder selbst ein.

## Unraid

Im Unraid-Terminal die Vorlage holen:

```sh
wget -O /boot/config/plugins/dockerMan/templates-user/my-ngpre-irc.xml \
  https://raw.githubusercontent.com/zer0de-r00tSec/NGpre-IRC-Client/main/unraid/ngpre-irc.xml
```

Dann **Docker > Add Container**, bei **Template** `ngpre-irc` wählen und auf **Apply** klicken. Erstes Passwort und
Fingerabdruck stehen im Log des Containers. In der App trägst du die IP des Unraid-Servers und Port 7697 ein.

Alles liegt unter `/mnt/user/appdata/ngpre-irc`. Der Container gibt die Ordner an `nobody:users` (99:100) und legt die
Root-Rechte danach ab. Passwort vergessen: in der Konsole des Containers `python3 -m ngpre_gateway passwd`, danach neu
starten.

## App

Ein eigenes Fenster für Windows, Linux und macOS. Aus dem Quelltext starten (braucht Node.js 22):

```sh
cd app
npm ci
npm start
```

Fertige Programme baut `npm run dist` oder die Action "App bauen" auf GitHub für alle drei Systeme. Sie sind nicht
signiert, deshalb fragen Windows und macOS beim ersten Start nach.

Beim ersten Anmelden zeigt die App den Fingerabdruck des Zertifikats. Vergleiche ihn mit `docker compose logs`. Danach
warnt sie, wenn er sich ändert. "30 Tage angemeldet bleiben" speichert die Anmeldung im Schlüsselbund des Systems; unter
Linux braucht das zum Beispiel GNOME Keyring oder KWallet.

Ein Rechtsklick-Befehl wird sofort ausgeführt, ebenso Hilfe und Module. Fehlt noch etwas (`<...>`), landet er in der
Textzeile und die Stelle ist markiert. Befehle aus der Menüleiste stehen erst in der Textzeile, gesendet wird mit Enter.

| Taste | |
|---|---|
| Tab | Nick, Channel oder Befehl vervollständigen |
| Pfeil hoch/runter | Zuletzt Gesendetes |
| Bild hoch/runter | Im Verlauf blättern, mit Strg das Fenster wechseln |
| Strg+F, Strg+S | Suchen, Netze |

### Aussehen

Unter **Einstellungen > Allgemein** stehen Schriftart, Laganzeige, Nickliste, Channelmodi und der eigene Nick. **Farben, Schrift
und Hintergrund** ändert jede Farbe mit Vorschau und setzt ein Hintergrundbild: ganz zeigen, füllen, strecken oder kacheln, dazu
Größe und Position. Der Stil gilt für das Gerät und lässt sich als `.ngpre-stil` exportieren und importieren.

### Spotify

Läuft Spotify auf dem Rechner, an dem du sitzt, erscheint oben rechts ein kleiner Player. Beim Darüberfahren zeigt er Cover
und Album; das Cover lädt die App von Spotify. `/np` schreibt den Titel in den Chat, `/play`, `/pause`, `/skip` und `/prev`
steuern. Die Ansage baust du dir in den Einstellungen selbst, zum Beispiel `/me hört {titel}[ von {interpret}]`. Unter Windows
gibt es kein Cover und kein Album. Findet die App Spotify nicht, steht der Grund beim Darüberfahren, und in den Einstellungen
wählst du eine andere Quelle.

### Systeminfo

`/sysinfo` schreibt Prozessor, Speicher, Grafik und mehr in den Chat, `/sysinfo -e` zeigt es nur dir. Was drinsteht, wie es
aussieht und ob es um deinen Rechner oder den Docker-Server geht, stellst du unter **Einstellungen > Systeminfo** ein. Rechnername,
Adressen und Seriennummern sind nie dabei.

## Konfiguration

| Datei | Inhalt |
|---|---|
| `config/gateway.yaml` | Port, Zertifikat, Anmeldung, Aufbewahrung des Verlaufs ([Beispiel](config/gateway.example.yaml)) |
| `config/client.yaml` | Nick, Netze, ZoiteChat-Einstellungen; schreibt auch die App ([Beispiel](config/client.example.yaml)) |
| `config/menus/*.yaml` | Eigene Menüs, siehe unten |
| `data/addons/` | Eigene Module: `.py` und `.lua` werden beim Start geladen, sonst `/load datei.py` |
| `keys/master.key` | Schlüssel für Verlauf, FiSH-Keys und Passwörter. **Getrennt sichern.** Ohne ihn sind die Daten verloren |

Vorhandene HexChat-Skripte mit `import hexchat` laufen ohne Änderung weiter.

## Eigene Menüs

Jede Datei in `config/menus/` ergänzt die Menüs der App. Heißt sie wie eine
[mitgelieferte](gateway/ngpre_gateway/menus), ersetzt sie diese; eine leere Datei schaltet sie ab. Nach dem Ändern in der
App **Einstellungen > Menüs und Module neu laden** wählen, ein Neustart ist nicht nötig.

```yaml
menu: Bots                  # neues Menü, oder ein vorhandenes ergänzen
where: [bar, text, nick]    # Menüleiste, Rechtsklick im Text, Rechtsklick auf einen Nick
items:
  - label: MeinBot
    nicks: [MeinBot]        # Rechtsklick auf diesen Nick zeigt die Befehle direkt
    channel: "#MeinChannel" # dorthin wechseln, wenn gerade das Server-Fenster offen ist
    items:
      - {label: Suchen, cmd: "!suche <text>", help: Erklärung beim Darüberfahren}
      - "-"                 # Trennlinie
      - {label: Begrüßen, cmd: "hallo %s in %c"}   # %s = Nick, %c = Channel
```

`<...>` ist ein Platzhalter und wird in der Textzeile gleich markiert. Ein Rechtsklick-Befehl ohne Platzhalter wird
sofort gesendet. `send: true` oder `send: false` am Eintrag ändert das.

## Sicherheit

- Die App spricht nur TLS 1.3 mit dem Docker, auch lokal. Es gibt kein HTTP und keine Webseite.
- Zum IRC-Server oder BNC geht es immer über TLS, auch bei `/server` und `/newserver -insecure`. Ungültige Zertifikate
  werden abgelehnt. Eine Ausnahme gibt es nur pro Netz mit `allow_invalid_cert: true` oder im Befehl mit `-ssl-noverify`.
- Anmeldung einmal pro Sitzung oder mit "angemeldet bleiben" für 30 Tage. Abmelden geht immer, auch für alle Geräte.
  Nach fünf falschen Passwörtern wird gesperrt.
- Verlaufstexte, FiSH-Schlüssel und Netz-Passwörter liegen verschlüsselt auf der Platte. Namen von Netzen und Channels
  sowie Zeitstempel stehen im Klartext in der Datenbank. Wer `data` und `keys` hat, kann alles lesen.
- DCC ist vom IRC-Protokoll her unverschlüsselt. Angebote werden nie automatisch angenommen.

Passwort vergessen: `docker compose exec ngpre-irc python3 -m ngpre_gateway passwd`, danach
`docker compose restart`.

## Entwicklung

`core/` enthält das Headless-Frontend in C und die Anpassungen am ZoiteChat-Quelltext, `gateway/` den Python-Teil,
`app/` die Desktop-App.

```sh
docker build -t ngpre-irc-client .
pip install pytest pyyaml cryptography            # dazu ngircd aus der Paketverwaltung
NGPRE_IMAGE=ngpre-irc-client pytest tests/test_image.py
NGPRE_CORE=/pfad/zu/ngpre-core pytest tests/test_menus.py tests/test_echo.py tests/test_e2e.py
cd app && npm test && npm run test:e2e           # bedient die echte App, braucht NGPRE_CORE und xvfb
```

## Lizenz

GPL-2.0-or-later wie ZoiteChat, siehe [LICENSE](LICENSE).

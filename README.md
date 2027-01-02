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

Ein Channel mit neuen Nachrichten wird fett, bei einer Erwähnung farbig. Wie viele es sind, zeigt die App nur auf Wunsch:
für alle unter **Ansicht > Ungelesene zählen**, für ein einzelnes Fenster per Rechtsklick darauf in der Liste.

| Taste | |
|---|---|
| Tab | Nick, Channel oder Befehl vervollständigen |
| Pfeil hoch/runter | Zuletzt Gesendetes |
| Bild hoch/runter | Im Verlauf blättern, mit Strg das Fenster wechseln |
| Strg+F, Strg+S | Suchen, Netze |

### Aussehen

Unter **Einstellungen > Allgemein** stehen Schriftart, Laganzeige, Nickliste, Channelmodi und der eigene Nick. **Farben, Schrift
und Hintergrund** ändert jede Farbe per Klick in die Vorschau, mit allen IRC-Farben als Palette, und setzt ein Hintergrundbild: ganz zeigen, füllen, strecken oder kacheln, dazu
Größe und Position. Der Stil gilt für das Gerät und lässt sich als `.ngpre-stil` exportieren und importieren.

Jede Gruppe hat ihre eigene Farbe: Uhrzeit, Nicks, Nachrichten, Notice, Ansagen (Notice an den ganzen Channel), jedes Ereignis
wie Betreten oder Kick, Links und fünf Arten von Linien. Was du nicht änderst, folgt den Grundfarben. Die Nickliste färbt
Nicks nach ihrem Status und zieht bei Op oder Voice sofort nach, das lässt sich abschalten.

### Aus anderem Client übernehmen

**NGpre > Aus anderem Client übernehmen** holt Netze, Channels, Nicks, Passwörter und FiSH-Schlüssel aus ZoiteChat, HexChat,
XChat, mIRC, irssi und WeeChat. Die App findet die üblichen Ordner selbst und zeigt vorher, was kommt. Server ohne TLS stellt sie
auf TLS um. Nicht lesbar sind Passwörter aus mIRC ab 7.33, aus dem Schlüsselbund und aus WeeChat mit Passphrase, die App sagt
es dann beim jeweiligen Netz. Befehle beim Verbinden kommen nur mit, wenn sie hier laufen und kein Passwort enthalten.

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

## Handy

Der Docker liefert auf Wunsch dieselbe Oberfläche als Web-App, ausgelegt aufs Querformat. Sie ist ab Werk aus.

1. `NGPRE_WEB=1` setzen (Unraid: **Web-App fürs Handy** auf `1`) oder in `config/gateway.yaml` `web: {enabled: true}`. Der Docker
   antwortet dann zusätzlich auf Port 7698, nur per HTTPS.
2. Das Handy muss dem Zertifikat vertrauen. Am einfachsten geht das mit einer eigenen Domain und einem Reverse-Proxy.
3. **iPhone:** Adresse in Safari öffnen, **Teilen > Zum Home-Bildschirm**, dann über das neue Symbol starten und anmelden.
   **Android:** die APK installieren und die Adresse eintragen, oder in Chrome **Zum Startbildschirm hinzufügen**.

Langes Drücken ersetzt den Rechtsklick. `☰` und `☺` oben klappen die Channels und die Nickliste ein und aus. Spotify und
Benachrichtigungen gibt es nur in der Desktop-App: Im Hintergrund schläft die Web-App, der Verlauf ist beim Öffnen wieder da.

### Reverse-Proxy

| | |
|---|---|
| Ziel | `https://<IP des Dockers>:7698`, also auch intern HTTPS |
| Zertifikat des Ziels | selbst signiert, Prüfung dort abschalten (Pangolin: ab Werk so) |
| WebSocket | nötig |
| `Host`-Header | unverändert durchreichen |
| Anmeldung am Proxy (SSO, PIN) | aus, sonst landet die App auf einer fremden Anmeldeseite |

Port 7697 der Desktop-App gehört nicht ins Internet und braucht keine Freigabe.

Ohne weitere Angabe zählen alle Fehlversuche über den Proxy gemeinsam: Rät jemand Passwörter, kannst auch du dich vorübergehend
nicht neu anmelden; wer angemeldet ist, bleibt es. Mit der Adresse des Proxys unter `web.trusted_proxies` wird nur der Angreifer
gesperrt. Trage dort nichts ein, was nicht selbst `X-Forwarded-For` setzt.

### Android-App bauen

`android/build.sh` baut die APK ohne Android Studio. Updates müssen mit demselben Schlüssel signiert sein. Für die Action
"App bauen" legst du ihn als Secrets `ANDROID_KEYSTORE` (base64) und `ANDROID_KEYSTORE_PASS` ab.

## Konfiguration

| Datei | Inhalt |
|---|---|
| `config/gateway.yaml` | Port, Zertifikat, Anmeldung, Aufbewahrung des Verlaufs ([Beispiel](config/gateway.example.yaml)) |
| `config/client.yaml` | Nick, Netze, ZoiteChat-Einstellungen; schreibt auch die App ([Beispiel](config/client.example.yaml)) |
| `config/menus/*.yaml` | Eigene Menüs, siehe unten |
| `data/addons/` | Eigene Module: `.py` und `.lua` werden beim Start geladen, sonst `/load datei.py` |
| `keys/master.key` | Schlüssel für Verlauf, FiSH-Keys und Passwörter. **Getrennt sichern.** Ohne ihn sind die Daten verloren |

`NGPRE_HISTORY_DAYS` und `NGPRE_HISTORY_LINES` begrenzen den Verlauf auf so viele Tage und so viele Zeilen je Fenster, in
Unraid als **Verlauf: Tage** und **Verlauf: Zeilen je Fenster**, bei Docker Compose in `.env`. Es gilt, was zuerst erreicht ist.
`0` heißt unbegrenzt, leer gilt `gateway.yaml`. **Was darüber liegt, wird beim Start und alle sechs Stunden endgültig gelöscht.**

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

- Die App spricht nur TLS 1.3 mit dem Docker, auch lokal. Auf diesem Port gibt es kein HTTP.
- Die Web-App ist aus, bis du sie einschaltest. Sie hat einen eigenen Port, nur HTTPS mit TLS 1.3, und zeigt ohne Anmeldung nur die
  Anmeldeseite. Die Anmeldung liegt in einem Cookie, das Skripte nicht lesen können; fremde Webseiten können sie nicht
  benutzen. Passwörter unter 10 Zeichen gelten hier nicht.
- **Wer das Passwort kennt, kann Module laden und damit im Container alles.** Nimm für den Zugang aus dem Internet ein langes.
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
`app/` die Desktop-App, `web/` die Zusätze fürs Handy und `android/` die APK.

```sh
docker build -t ngpre-irc-client .
pip install pytest pyyaml cryptography aiohttp            # dazu ngircd aus der Paketverwaltung
NGPRE_IMAGE=ngpre-irc-client pytest tests/test_image.py
NGPRE_CORE=/pfad/zu/ngpre-core pytest tests/test_importer.py tests/test_menus.py tests/test_echo.py tests/test_e2e.py tests/test_web.py
NGPRE_CORE=/pfad/zu/ngpre-core node web/test/web.mjs   # bedient die Web-App, braucht Playwright
cd app && npm test && npm run test:e2e           # bedient die echte App, braucht NGPRE_CORE und xvfb
```

## Lizenz

GPL-2.0-or-later wie ZoiteChat, siehe [LICENSE](LICENSE).

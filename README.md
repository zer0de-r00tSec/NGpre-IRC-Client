# NGpre-IRC-Client

Ein IRC-Client auf Basis von [ZoiteChat](https://github.com/ZoiteChat/zoitechat) (HexChat-Nachfolger), der aus zwei Teilen
besteht. **Du brauchst beide:**

| Teil | Wo er läuft | Was er macht |
|---|---|---|
| **Server** (Docker) | Auf einem Rechner, der immer an ist, zum Beispiel Unraid, NAS oder vServer | Hält die Verbindung zum IRC und speichert Verlauf, FiSH-Schlüssel und Skripte. Er hat kein eigenes Fenster |
| **Client** (App) | Auf deinem PC mit Windows, Linux oder macOS, auf Wunsch auch am Handy | Das Fenster, in dem du schreibst und alles einstellst |

```
Client (App)  --TLS 1.3-->  Server (Docker, mit ZoiteChat-Kern)  --TLS-->  BNC / IRC-Server
```

Schließt du die App, bleibt der Server online. Beim nächsten Öffnen ist der ganze Verlauf da.

**So geht es los:**

1. [Server starten](#1-server-docker), mit Docker Compose oder auf Unraid.
2. Im Log des Servers das erste Passwort und den Fingerabdruck ablesen.
3. [App holen](#2-client-app), Adresse des Servers, Port 7697 und das Passwort eintragen.
4. In der App Nick und Netze einstellen. Voreingestellt ist `irc.ngp.re:+6697` mit `#NGPre.Talk`.

## 1. Server (Docker)

Das hier startet nur den Server. Ein Fenster geht dabei nicht auf, dafür ist die [App](#2-client-app) da.

### Docker Compose

```sh
git clone https://github.com/zer0de-r00tSec/NGpre-IRC-Client.git
cd NGpre-IRC-Client
mkdir -p data keys
docker compose up -d --build   # baut und startet den Server
docker compose logs            # zeigt erstes Passwort und Fingerabdruck des Zertifikats
```

Das erste Passwort wird nur dieses eine Mal angezeigt. Läuft dein Benutzer nicht mit der ID 1000, lege vorher eine `.env` mit
`PUID=` und `PGID=` an (Werte: `id -u`, `id -g`).

### Unraid

Im Unraid-Terminal die Vorlage holen:

```sh
wget -O /boot/config/plugins/dockerMan/templates-user/my-ngpre-irc.xml \
  https://raw.githubusercontent.com/zer0de-r00tSec/NGpre-IRC-Client/main/unraid/ngpre-irc.xml
```

Dann **Docker > Add Container**, bei **Template** `ngpre-irc` wählen und auf **Apply** klicken. Erstes Passwort und
Fingerabdruck stehen im Log des Containers. In der App trägst du die IP des Unraid-Servers und Port 7697 ein.

Alles liegt unter `/mnt/user/appdata/ngpre-irc`. Der Container gibt die Ordner an `nobody:users` (99:100) und legt die
Root-Rechte danach ab.

### Passwort vergessen

Docker Compose: `docker compose exec ngpre-irc python3 -m ngpre_gateway passwd`, danach `docker compose restart`.
Unraid: in der Konsole des Containers `python3 -m ngpre_gateway passwd`, danach den Container neu starten.

## 2. Client (App)

Ein eigenes Fenster für Windows, Linux und macOS. Die App läuft auf deinem PC und nicht im Docker.

### App holen

Lade die Datei für dein System unter [Releases](https://github.com/zer0de-r00tSec/NGpre-IRC-Client/releases/latest). Installieren musst du nichts, du startest sie direkt:

| System | Datei | Starten |
|---|---|---|
| Linux | `NGpre-IRC-…-linux-x86_64.AppImage` | Einmal ausführbar machen (`chmod +x`), dann doppelklicken |
| Windows | `NGpre-IRC-…-win-x64-portable.exe` | Doppelklicken. Warnt Windows, auf **Weitere Informationen > Trotzdem ausführen** |
| macOS | `NGpre-IRC-…-mac-arm64.dmg` (Apple-Chip) oder `-mac-x64.dmg` (Intel) | Öffnen und die App herausziehen. Blockt macOS sie, **Systemeinstellungen > Datenschutz & Sicherheit > Dennoch öffnen** |
| Android | `NGpre-IRC-…-android.apk` | Siehe [Handy](#3-handy-freiwillig) |

Die Warnungen kommen, weil die Programme nicht bei Microsoft und Apple angemeldet sind. `SHA256SUMS.txt` enthält die Prüfsummen.

**Linux mit Eintrag im Startmenü:** Lege das AppImage in einen Ordner und starte dort die
[install.sh](https://github.com/zer0de-r00tSec/NGpre-IRC-Client/blob/main/app/install.sh), ohne sudo davor:

```sh
wget https://raw.githubusercontent.com/zer0de-r00tSec/NGpre-IRC-Client/main/app/install.sh
bash install.sh
```

Die App landet in `/opt/ngpre-irc` und im Startmenü unter Internet. Zum Aktualisieren legst du das neue AppImage dazu und
startest das Skript noch einmal. `bash install.sh --remove` entfernt alles wieder, deine Einstellungen bleiben.

### Anmelden

Trage die Adresse des Servers, Port 7697 und das Passwort aus dem Log ein. Beim ersten Mal zeigt die App den Fingerabdruck des
Zertifikats. Vergleiche ihn mit dem Log. Danach warnt sie, wenn er sich ändert. "30 Tage angemeldet bleiben" speichert die
Anmeldung im Schlüsselbund des Systems; unter Linux braucht das zum Beispiel GNOME Keyring oder KWallet.

### Bedienen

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

## 3. Handy (freiwillig)

Der Server liefert auf Wunsch dieselbe Oberfläche als Web-App, ausgelegt aufs Querformat. Sie ist ab Werk aus.

1. `NGPRE_WEB=1` setzen (Unraid: **Web-App fürs Handy** auf `1`) oder in `config/gateway.yaml` `web: {enabled: true}`. Der Docker
   antwortet dann zusätzlich auf Port 7698, nur per HTTPS.
2. Das Handy muss dem Zertifikat vertrauen. Am einfachsten geht das mit einer eigenen Domain und einem Reverse-Proxy.
3. **iPhone:** Adresse in Safari öffnen, **Teilen > Zum Home-Bildschirm**, dann über das neue Symbol starten und anmelden.
   **Android:** die APK aus den [Releases](https://github.com/zer0de-r00tSec/NGpre-IRC-Client/releases/latest) installieren und die Adresse eintragen, oder in Chrome **Zum Startbildschirm hinzufügen**.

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

## Server einstellen

Nick, Netze und Aussehen stellst du in der App ein. Diese Dateien liegen auf dem Server:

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

### App aus dem Quelltext

Braucht Node.js 22, auf dem PC und nicht auf dem Server:

```sh
git clone https://github.com/zer0de-r00tSec/NGpre-IRC-Client.git
cd NGpre-IRC-Client/app
npm ci
npm start                # startet die App
npm run dist             # baut ein Programm für dein System nach dist/
```

Die Action "App bauen" baut auf GitHub die Programme für alle drei Systeme und die APK.

**Neues Release:** Version erhöhen, unter **Releases > Draft a new release** einen Tag wie `v0.6.3` anlegen und veröffentlichen. Die
Action hängt die Programme selbst an, das dauert etwa 10 bis 20 Minuten.

### Android-App bauen

`android/build.sh` baut die APK ohne Android Studio. Updates müssen mit demselben Schlüssel signiert sein. Für die Action
"App bauen" legst du ihn als Secrets `ANDROID_KEYSTORE` (base64) und `ANDROID_KEYSTORE_PASS` ab. Ohne Secrets nimmt sie die fertig signierte Datei aus `android/fertig/`.

## Lizenz

GPL-2.0-or-later wie ZoiteChat, siehe [LICENSE](LICENSE).

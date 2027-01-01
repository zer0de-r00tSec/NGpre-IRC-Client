# NGpre IRC Client

Ein IRC-Client auf Basis von [ZoiteChat](https://github.com/ZoiteChat/zoitechat) (HexChat-Nachfolger), der dauerhaft
in Docker läuft. Verbindung, Verlauf, FiSH und Skripte bleiben online, auch wenn die App geschlossen ist.

**Stand:** Der Docker-Kern ist fertig. Die Desktop-App und die Bot-Menüs folgen. Ohne App lässt sich der Kern noch
nicht bequem bedienen, das Protokoll steht in [docs/PROTOKOLL.md](docs/PROTOKOLL.md).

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

## Konfiguration

| Datei | Inhalt |
|---|---|
| `config/gateway.yaml` | Port, Zertifikat, Anmeldung, Aufbewahrung des Verlaufs ([Beispiel](config/gateway.example.yaml)) |
| `config/client.yaml` | Nick, Netze, ZoiteChat-Einstellungen; schreibt auch die App ([Beispiel](config/client.example.yaml)) |
| `data/addons/` | Eigene Module: `.py` und `.lua` werden beim Start geladen, sonst `/load datei.py` |
| `keys/master.key` | Schlüssel für Verlauf, FiSH-Keys und Passwörter. **Getrennt sichern.** Ohne ihn sind die Daten verloren |

HexChat-Skripte in Lua laufen unverändert. In Python-Skripten `import hexchat` durch `import zoitechat as hexchat` ersetzen.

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

`core/` enthält das Headless-Frontend in C und die Anpassungen am ZoiteChat-Quelltext, `gateway/` den Python-Teil.

```sh
docker build -t ngpre-irc-client .
pip install pytest pyyaml cryptography            # dazu ngircd aus der Paketverwaltung
NGPRE_IMAGE=ngpre-irc-client pytest tests/test_image.py
NGPRE_CORE=/pfad/zu/ngpre-core pytest tests/test_e2e.py
```

## Lizenz

GPL-2.0-or-later wie ZoiteChat, siehe [LICENSE](LICENSE).

# Docker

```sh
git clone https://github.com/zer0de-r00tSec/NGpre-IRC-Client.git
cd NGpre-IRC-Client
mkdir -p data keys
docker compose up -d --build
docker compose logs
```

Im Log stehen das erste Passwort und der Fingerabdruck des Zertifikats. Beides brauchst du für die erste Anmeldung in der
[App](App). Das Passwort wird nur dieses eine Mal angezeigt.

Läuft dein Benutzer nicht mit der ID 1000, lege vorher eine `.env` mit `PUID=` und `PGID=` an (Werte: `id -u`, `id -g`).

Statt selbst zu bauen kannst du das fertige Image `ghcr.io/zer0de-r00tsec/ngpre-irc-client:latest` verwenden (x86-64).

| Ordner | Inhalt |
|---|---|
| `config` | `gateway.yaml` (Port, Zertifikat, Anmeldung), `client.yaml` (Nick, Netze), `menus/` |
| `data` | Verlauf, Zertifikat, eigene Module in `addons/` |
| `keys` | `master.key` |

**Sichere `keys/master.key` getrennt.** Ohne die Datei sind Verlauf, FiSH-Schlüssel und Netz-Passwörter verloren.

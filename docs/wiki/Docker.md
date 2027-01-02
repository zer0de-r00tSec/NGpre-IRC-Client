# Server mit Docker Compose

Das hier startet den **Server**. Er hat kein Fenster, zum Schreiben brauchst du danach die [App](App) auf deinem PC.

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

`NGPRE_HISTORY_DAYS` und `NGPRE_HISTORY_LINES` begrenzen den Verlauf auf so viele Tage und so viele Zeilen je Fenster, in
Unraid als **Verlauf: Tage** und **Verlauf: Zeilen je Fenster**, bei Docker Compose in `.env`. Es gilt, was zuerst erreicht ist.
`0` heißt unbegrenzt, leer gilt `gateway.yaml`. **Was darüber liegt, wird beim Start und alle sechs Stunden endgültig gelöscht.**

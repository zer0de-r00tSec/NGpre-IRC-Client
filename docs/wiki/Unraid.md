# Server auf Unraid

Das hier startet den **Server**. Er hat kein Fenster, zum Schreiben brauchst du danach die [App](App) auf deinem PC.

1. Im Unraid-Terminal die Vorlage holen:
   ```sh
   wget -O /boot/config/plugins/dockerMan/templates-user/my-ngpre-irc.xml https://raw.githubusercontent.com/zer0de-r00tSec/NGpre-IRC-Client/main/unraid/ngpre-irc.xml
   ```
2. **Docker > Add Container** öffnen, bei **Template** `ngpre-irc` wählen und auf **Apply** klicken.
3. Im Log des Containers stehen das erste Passwort und der Fingerabdruck.
4. In der [App](App) die IP des Unraid-Servers und Port 7697 eintragen.

Alle Daten liegen unter `/mnt/user/appdata/ngpre-irc`. Sichere `keys/master.key` getrennt.

**Aktualisieren:** auf der Docker-Seite nach Updates suchen und den Container aktualisieren. Einstellungen und Verlauf
bleiben erhalten.

`NGPRE_HISTORY_DAYS` und `NGPRE_HISTORY_LINES` begrenzen den Verlauf auf so viele Tage und so viele Zeilen je Fenster, in
Unraid als **Verlauf: Tage** und **Verlauf: Zeilen je Fenster**, bei Docker Compose in `.env`. Es gilt, was zuerst erreicht ist.
`0` heißt unbegrenzt, leer gilt `gateway.yaml`. **Was darüber liegt, wird beim Start und alle sechs Stunden endgültig gelöscht.**

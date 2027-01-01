# Unraid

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

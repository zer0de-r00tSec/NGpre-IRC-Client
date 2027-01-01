# Probleme lösen

**Passwort vergessen**
Docker: `docker compose exec ngpre-irc python3 -m ngpre_gateway passwd`. Unraid: in der Konsole des Containers
`python3 -m ngpre_gateway passwd`. Danach den Container neu starten, alle Geräte müssen sich neu anmelden.

**Fingerabdruck noch einmal anzeigen**
Im Container `python3 -m ngpre_gateway fingerprint`.

**„... ist nicht beschreibbar“ im Log**
Die Ordner gehören einem anderen Benutzer. Trage `PUID` und `PGID` in die `.env` ein oder ändere den Besitzer der Ordner.

**Zu viele Fehlversuche**
Nach fünf falschen Passwörtern ist die Anmeldung eine Minute gesperrt, danach mit jedem Versuch länger.

**Der BNC wird abgelehnt**
Hat er ein selbst erstelltes Zertifikat, erlaube es bei diesem Netz in der App.

**FiSH-Nachrichten kommen als Zeichensalat an**
Bis 0.2.0 konnte ein Schlüsseltausch einen falschen Schlüssel unter dem eigenen Nick ablegen. Lösche ihn mit
`/delkey <eigener Nick>` und tausche neu. Das gilt auch für ein normales ZoiteChat auf der anderen Seite.

**Etwas anderes**
[Issue anlegen](https://github.com/zer0de-r00tSec/NGpre-IRC-Client/issues) und das Log anhängen. Entferne vorher die Zeile
mit dem Passwort.

# Handy

Dieselbe Oberfläche läuft als Web-App auf iPhone und Android, ausgelegt aufs Querformat. Sie ist ab Werk aus.

1. In Unraid **Web-App fürs Handy** auf `1` stellen, sonst `NGPRE_WEB=1` setzen. Der Docker antwortet dann auf Port 7698 per HTTPS.
2. Eine eigene Domain über einen Reverse-Proxy auf `https://<IP des Dockers>:7698` leiten, WebSocket erlaubt, ohne zusätzliche
   Anmeldung am Proxy.
3. **iPhone:** Adresse in Safari öffnen, **Teilen > Zum Home-Bildschirm**, über das neue Symbol starten und dort anmelden.
   **Android:** APK aus den [Releases](https://github.com/zer0de-r00tSec/NGpre-IRC-Client/releases) installieren und die Adresse eintragen (kommt mit dem ersten
   Release), oder in Chrome **Zum Startbildschirm hinzufügen**.

Langes Drücken ersetzt den Rechtsklick. `☰` und `☺` klappen die Channels und die Nickliste ein und aus. Spotify und
Benachrichtigungen gibt es nur in der Desktop-App.

Nimm ein langes Passwort: Wer es kennt, kann im Container alles.

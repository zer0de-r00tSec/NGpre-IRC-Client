# NGpre-IRC-Client

Ein IRC-Client auf Basis von [ZoiteChat](https://github.com/ZoiteChat/zoitechat), dem HexChat-Nachfolger. Er besteht aus zwei
Teilen, und **du brauchst beide:**

| Teil | Wo er läuft | Was er macht |
|---|---|---|
| **Server** (Docker) | Auf einem Rechner, der immer an ist | Bleibt im IRC online und speichert den Verlauf. Er hat kein eigenes Fenster |
| **Client** (App) | Auf deinem PC, auf Wunsch am Handy | Das Fenster, in dem du schreibst und alles einstellst |

![Bot-Menü](images/bots.png)

1. Server starten: mit [Docker Compose](Docker) oder auf [Unraid](Unraid)
2. Client holen und anmelden: [App](App), auf Wunsch auch fürs [Handy](Handy)
3. In der App [Netze und BNC](Netze-und-BNC) einstellen, voreingestellt ist `irc.ngp.re:+6697` mit `#NGPre.Talk`

Weiter: [Menüs](Menüs), [FiSH und Module](FiSH-und-Module), [Probleme lösen](Probleme-lösen)

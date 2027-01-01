# Netze und BNC

In der App unter **NGpre > Netze** (Strg+S), oder in `config/client.yaml`:

```yaml
networks:
  - name: NGpre
    servers: ["irc.ngp.re:+6697"]
    channels: ["#NGPre.Talk"]       # mit Schlüssel: "#kanal,schluessel"
    autoconnect: true

  - name: MeinBNC
    servers: ["bnc.example.org:+6697"]
    login: pass                     # ZNC: benutzer/netz:passwort
    password: "..."                 # wird beim Start verschlüsselt
    allow_invalid_cert: true        # nur bei selbst erstelltem Zertifikat
```

Nach Änderungen von Hand den Container neu starten. Die Verbindung läuft immer über SSL, unverschlüsselte Server gehen
nicht.

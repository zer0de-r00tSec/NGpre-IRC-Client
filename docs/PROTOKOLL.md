# Protokoll zwischen App und Docker

TLS 1.3 auf Port 7697, darin ein JSON-Objekt pro Zeile (UTF-8, `\n`). Die App merkt sich beim ersten Verbinden den
SHA-256-Fingerabdruck des Zertifikats und warnt, wenn er sich ändert.

## Web-App

Auf Port 7698 (ab Werk aus) laufen dieselben Objekte als Textnachrichten über `wss://.../ws`. Statt der ersten Zeile meldet
`POST /login` mit `{"password":"...","remember":true}` an und setzt das Cookie `__Host-ngpre`. `GET /session` sagt, ob es noch
gilt. `Origin` muss zur eigenen Adresse passen.

## Anmeldung

Die erste Zeile muss innerhalb von 15 Sekunden kommen, alles andere beendet die Verbindung ohne Antwort.

```json
{"op":"auth","password":"...","remember":true,"device":"Laptop"}
{"op":"auth","token":"..."}
```

Antwort `auth.ok` mit `token` und `expires` (Unix-Zeit), danach sofort `state`. Oder `auth.failed` mit `text`.
Mit `remember` gilt das Token 30 Tage, sonst höchstens 12 Stunden und nur bis zum Neustart des Containers.

`state` enthält `gateway` (Version), `buffers` (alle gespeicherten Fenster mit `unread` und `highlights`), `open` (gerade offene),
`servers`, `config`, `commands` (Menüs aus YAML und `errors`), `menus` (von Skripten), `asks` (offene Rückfragen) und `dccs`.

## Befehle

Mit `id` kommt `{"ev":"reply","re":id,"ok":true,...}` zurück, bei Fehlern `ok:false` und `text`.

| `op` | Felder | Wirkung |
|---|---|---|
| `input` | `buffer`, `text`, `plain` | Wie getippt. Mit `plain` wird `/` nicht als Befehl gelesen |
| `history` | `buffer`, `before` oder `after`, `limit` (max. 500) | `lines` in Lesereihenfolge, `more` |
| `search` | `text`, `buffer`, `before`, `limit` | Neueste Treffer zuerst; `next` als `before` weitergeben, 0 = Ende |
| `users` | `buffer` | Nickliste |
| `read` | `buffer`, `line` | Gelesen bis, gilt für alle Geräte |
| `counter` | `buffer`, `on` | Ungelesene in diesem Fenster zählen: `true`, `false` oder `null` (wie für alle eingestellt) |
| `focus`, `close` | `buffer` | Fenster wählen oder schließen |
| `buffer.delete` | `buffer` | Verlauf eines geschlossenen Fensters löschen |
| `connect`, `disconnect` | `network` | Netz verbinden oder trennen |
| `config.set` | `identity`, `networks`, `core`, `ui` | Ersetzt die genannten Abschnitte. Fehlt `password`, bleibt das alte; umbenennen mit `old_name` |
| `menus.reload` | `buffer` (Meldungen erscheinen im Server-Fenster dazu) | Liest die Menüs aus YAML neu und lädt Module aus `data/addons`, die noch nicht laufen. Alle Geräte bekommen `commands` |
| `modules` | | Geladene `modules`, ladbare `files`, entladene `builtin` und `fish` (Ziele mit Modus, nie der Schlüssel) |
| `addon.add` | `name`, `text`, `replace` | Skript in data/addons ablegen; `exists`, wenn es das schon gibt |
| `import.preview` | `files` (Name zu Base64), `user`, `folder` | Liest Einstellungen anderer Clients. Antwort: `client`, `networks`, `identity`, `fish`, `notes`, nie Passwörter oder Schlüssel |
| `import.apply` | wie oben, dazu `networks` (Namen), `identity`, `fish` (true/false) | Übernimmt die Auswahl. Vorhandene Netze und Schlüssel werden nur ergänzt |
| `pack.add` | `buffer`, `menus`, `addons` (Name zu Inhalt) | Dateien eines Pakets ablegen, gleichnamige ersetzen. Der Kern lädt die Module danach selbst |
| `sysinfo` | | `info` über den Server unter dem Docker |
| `answer` | `ask`, `value`, `cancel` | Rückfrage beantworten (ja/nein: `"1"` oder `"0"`) |
| `dcc.accept`, `dcc.abort` | `dcc` | |
| `rawlog` | `on` | Rohdaten mitlesen |
| `password` | `old`, `new` | Passwort ändern, meldet alle Geräte ab |
| `logout` | `all` | Dieses oder alle Geräte abmelden |
| `ping` | | |

## Ereignisse

`line` (`buffer`, `id`, `ts`, `level`, `kind`, `text`; `kind` nennt die Gruppe für die Farbe, siehe `kinds.py`, leer bei Skripten und älteren Zeilen), `buffer.open`, `buffer.close`, `buffer.delete`, `read`, `counter`, `topic`, `modes`,
`parted`, `user.add`, `user.update`, `user.del`, `user.clear`, `server`, `nick`, `server.close`, `lag` (`srv`, `ms`), `modules` (Liste neu holen), `typing`, `clear`,
`beep`, `flash`, `focus`, `input` (Skript ändert die Textzeile), `menu`, `menu.del`, `ask`, `ask.done`, `dcc`, `dcc.del`,
`chanlist.start`, `chanlist.item`, `chanlist.end`, `search` (aus `/lastlog`), `message`, `open_url`, `open_networks`,
`rawlog`, `config`, `core` (`running`), `logout`.

`level`: 0 ohne Markierung, 1 Ereignis, 2 Nachricht, 3 Erwähnung. `text` enthält mIRC-Farbcodes, ein Tabulator trennt
die Nickspalte vom Text.

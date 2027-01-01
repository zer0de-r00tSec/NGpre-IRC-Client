# FiSH und Module

## FiSH

| Befehl | |
|---|---|
| `/setkey <ziel> cbc:<schlüssel>` | Schlüssel setzen, ohne `cbc:` gilt ECB |
| `/keyx <nick>` | Schlüssel tauschen |
| `/delkey <ziel>` | Schlüssel löschen |
| `/topic+ <text>` | Topic verschlüsselt setzen |

Oder per Rechtsklick auf einen Nick, **Schlüssel tauschen** startet sofort. Alle Schlüssel zeigt **Einstellungen > FiSH-Schlüssel**. Die Schlüssel liegen verschlüsselt auf der Platte.

## Module

Python- und Lua-Skripte (`.py`, `.lua`) in `data/addons/` werden beim Start geladen. Im Betrieb geht `/load datei.py`,
`/unload datei.py` und `/reload datei.py`. HexChat-Skripte mit `import hexchat` laufen ohne Änderung. Skripte mit eigenen
GTK-Fenstern gehen nicht, weil der Kern keine Oberfläche hat.

Unter **Einstellungen > Module verwalten** lädst und entlädst du sie und schickst mit **Addon vom Rechner hinzufügen** eine Datei direkt aus der
App in den Docker.

Module laufen mit allen Rechten des Containers. Lade nur, was du kennst.

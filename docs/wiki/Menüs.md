# Menüs

Im Menü **Bots** stehen die Befehle von Patrick-Star (Suche) und N3wsB0t (News-Feeds). Ein Rechtsklick auf den Nick eines
Bots zeigt sie auch.

## Eigene Menüs

Lege eine YAML-Datei in `config/menus/` und wähle **Einstellungen > Menüs und Module neu laden**. Ein Neustart ist nicht nötig.

```yaml
menu: Bots                  # neues Menü, oder ein vorhandenes ergänzen
where: [bar, text, nick]    # Menüleiste, Rechtsklick im Text, Rechtsklick auf einen Nick
items:
  - label: MeinBot
    nicks: [MeinBot]        # Rechtsklick auf diesen Nick zeigt die Befehle direkt
    channel: "#MeinChannel" # dorthin wechseln, wenn gerade das Server-Fenster offen ist
    items:
      - {label: Suchen, cmd: "!suche <text>", help: Erklärung beim Darüberfahren}
      - "-"                 # Trennlinie
      - {label: Begrüßen, cmd: "hallo %s in %c"}   # %s = Nick, %c = Channel
```

- `<...>` ist ein Platzhalter und wird in der Textzeile gleich markiert.
- `send: true` sendet beim Klick immer sofort, `send: false` nie. Ohne Angabe senden Rechtsklicks ohne Platzhalter sofort.
- Fertige Pakete (`.ngpre-paket`) mit Menüs und Modulen installiert **Einstellungen > Erweiterung installieren**.
- Heißt die Datei wie eine [mitgelieferte](https://github.com/zer0de-r00tSec/NGpre-IRC-Client/tree/main/gateway/ngpre_gateway/menus),
  ersetzt sie diese. Eine leere Datei schaltet das Menü ab.
- Dateien mit Fehlern werden übersprungen, die App nennt Datei und Grund.

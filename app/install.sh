#!/bin/bash
# Installiert das AppImage aus diesem Ordner nach /opt/ngpre-irc und legt einen Eintrag im Startmenü an (unter Internet).
#   bash install.sh            installieren oder aktualisieren, nimmt das neueste AppImage
#   bash install.sh --remove   wieder entfernen; deine Einstellungen bleiben
# Das Passwort fragt sudo selbst ab.
set -euo pipefail

ziel=/opt/ngpre-irc
eintrag=/usr/local/share/applications/ngpre-irc-client.desktop
eigener="${XDG_DATA_HOME:-$HOME/.local/share}/applications/ngpre-irc-client.desktop"
ende() { echo "$*" >&2; exit 1; }

case "${1:-}" in
  '') ;;
  --remove)
    sudo rm -rf "$ziel" "$eintrag"
    echo "Entfernt. Deine Einstellungen liegen weiter in ${XDG_CONFIG_HOME:-$HOME/.config}."
    exit ;;
  *) ende "Unbekannt: $1. Möglich ist nur --remove." ;;
esac

ordner=$(dirname "$(readlink -f "$0")")
case "$ordner/" in "$ziel"/*) ende "Bitte nicht aus $ziel starten, der Ordner wird ersetzt." ;; esac
shopt -s nullglob
dateien=("$ordner"/NGpre-IRC-*.AppImage)
[ ${#dateien[@]} -gt 0 ] || ende "In $ordner liegt kein AppImage. Lade es hier und lege es daneben:
https://github.com/zer0de-r00tSec/NGpre-IRC-Client/releases/latest"
app=$(printf '%s\n' "${dateien[@]}" | sort -V | tail -n 1)

# Ausgepackt braucht die App kein FUSE und läuft mit der Sandbox von Chromium, die im AppImage aus ist
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp "$app" "$tmp/app"
chmod +x "$tmp/app"
(cd "$tmp" && ./app --appimage-extract >/dev/null) || ende "$(basename "$app") lässt sich nicht auspacken. Ist es vollständig geladen?"
neu=$tmp/squashfs-root
icon=usr/share/icons/hicolor/1024x1024/apps/ngpre-irc-client.png
for teil in ngpre-irc-client chrome-sandbox "$icon"; do
  [ -f "$neu/$teil" ] || ende "$(basename "$app") sieht anders aus als erwartet, $teil fehlt."
done
chmod -R u=rwX,go=rX "$neu"

cat > "$tmp/eintrag" <<EOF
[Desktop Entry]
Type=Application
Name=NGpre-IRC-Client
Comment=IRC-Client
Exec=$ziel/ngpre-irc-client %U
Icon=$ziel/$icon
Terminal=false
Categories=Network;IRCClient;
StartupWMClass=NGpre-IRC-Client
EOF

# Erst fertig kopieren, dann tauschen: bricht es vorher ab, bleibt die alte Version heil
sudo rm -rf "$ziel.neu"
sudo cp -r "$neu" "$ziel.neu"
sudo chown -R root:root "$ziel.neu"
sudo chmod 4755 "$ziel.neu/chrome-sandbox"
sudo rm -rf "$ziel"
sudo mv "$ziel.neu" "$ziel"
sudo install -D -m 644 "$tmp/eintrag" "$eintrag"

echo "Fertig: $(basename "$app") ist installiert. Läuft die App noch, starte sie neu."
if [ -f "$eigener" ]; then
  echo "Hinweis: $eigener geht im Startmenü vor. Startet dort die alte Version, lösche die Datei."
fi

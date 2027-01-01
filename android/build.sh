#!/bin/sh
# Baut die Android-App ohne Android Studio.
# Ubuntu/Debian: apt install default-jdk-headless aapt2 dalvik-exchange zipalign apksigner zip curl
#
# Signieren: NGPRE_KEYSTORE=/pfad/datei NGPRE_KEYSTORE_PASS=... ./build.sh
# Ohne diese Angaben entsteht einmalig ein eigener Schlüssel in android/eigener.keystore. Er gehört nicht ins Repo.
# Android nimmt Updates nur an, wenn sie mit demselben Schlüssel signiert sind: also gut aufheben.
set -eu
cd "$(dirname "$0")"
version=$(python3 -c 'import json; print(json.load(open("../app/package.json"))["version"])')
code=$(echo "$version" | awk -F. '{print $1 * 10000 + $2 * 100 + $3}')
out=dist/NGpre-IRC-$version-android.apk
cache=${NGPRE_CACHE:-$HOME/.cache/ngpre-android}

# Die Schnittstellen von Android 14 zum Übersetzen, aus Maven Central. Nichts davon landet in der App.
sdk=$cache/android-14.jar
sum=6be2218c6a53fe3c57bc22ebdc723edcb7270a8a6f187545708aa5c0ed813977
if [ ! -f "$sdk" ]; then
  mkdir -p "$cache"
  curl -fsSL --retry 5 --retry-delay 5 -o "$sdk.tmp" \
    https://repo1.maven.org/maven2/org/robolectric/android-all/14-robolectric-10818077/android-all-14-robolectric-10818077.jar
  echo "$sum  $sdk.tmp" | sha256sum -c - >/dev/null
  mv "$sdk.tmp" "$sdk"
fi

if [ -z "${NGPRE_KEYSTORE:-}" ]; then
  NGPRE_KEYSTORE=$PWD/eigener.keystore
  NGPRE_KEYSTORE_PASS=ngpre-eigener-schluessel
  [ -f "$NGPRE_KEYSTORE" ] || keytool -genkeypair -keystore "$NGPRE_KEYSTORE" -storetype PKCS12 -storepass "$NGPRE_KEYSTORE_PASS" \
    -alias ngpre -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=NGpre-IRC-Client" 2>/dev/null
fi
export NGPRE_KEYSTORE_PASS

rm -rf dist
mkdir -p dist/gen dist/classes
aapt2 compile --dir res -o dist/res.zip
aapt2 link -o dist/app.apk -I "$sdk" --manifest AndroidManifest.xml --java dist/gen dist/res.zip \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "$code" --version-name "$version"
javac -nowarn -Xlint:-options --release 8 -encoding UTF-8 -classpath "$sdk" -d dist/classes \
  $(find src dist/gen -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output=dist/classes.dex dist/classes
(cd dist && zip -q app.apk classes.dex)
zipalign -f 4 dist/app.apk dist/aligned.apk
apksigner sign --ks "$NGPRE_KEYSTORE" --ks-pass env:NGPRE_KEYSTORE_PASS --out "$out" dist/aligned.apk
apksigner verify --verbose "$out" | head -4
rm -rf dist/gen dist/classes dist/*.dex dist/res.zip dist/app.apk dist/aligned.apk dist/*.idsig
ls -l "$out"

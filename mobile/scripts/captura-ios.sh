#!/usr/bin/env bash
# Abre la app en un simulador de iPhone. Falla si la app se cierra; la captura se revisa a la vista.
set -euo pipefail
app=biz.minube.app
mkdir -p capturas
device=$(xcrun simctl list devices available | grep -oE 'iPhone [0-9]+ Pro Max \([0-9A-F-]{36}\)' | tail -1 | grep -oE '[0-9A-F-]{36}')
xcrun simctl boot "$device" || true
xcrun simctl bootstatus "$device" -b
xcrun simctl install "$device" build/Build/Products/Release-iphonesimulator/App.app
xcrun simctl launch "$device" "$app"
# El simulador del servidor tarda en pintar la primera vez.
sleep 60
xcrun simctl io "$device" screenshot capturas/ios-inicio.png
sips -Z 1400 capturas/ios-inicio.png --out "$TMPDIR/ios-inicio.png" >/dev/null
bash scripts/captura-al-registro.sh "$TMPDIR/ios-inicio.png"
xcrun simctl spawn "$device" launchctl list | grep "$app"

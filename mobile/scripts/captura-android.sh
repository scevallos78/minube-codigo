#!/usr/bin/env bash
# Abre la app en el emulador con internet y sin él. Falla si la app se cierra o no muestra lo esperado.
set -euo pipefail
app=biz.minube.app
mkdir -p capturas

# Uso: esperar_texto <nombre de la captura> <expresión que debe verse en la pantalla>
esperar_texto() {
	local visto=""
	for _ in $(seq 1 20); do
		sleep 3
		adb shell uiautomator dump /sdcard/pantalla.xml >/dev/null 2>&1 || true
		visto=$(adb shell cat /sdcard/pantalla.xml 2>/dev/null | grep -oE '(text|content-desc)="[^"]+"' | tr '\n' ' ' || true)
		if grep -qiE "$2" <<<"$visto"; then break; fi
	done
	adb exec-out screencap -p > "capturas/$1.png"
	echo "Pantalla $1: $visto"
	bash scripts/captura-al-registro.sh "capturas/$1.png"
	adb shell pidof "$app"
	grep -qiE "$2" <<<"$visto"
}

adb install -r android/app/build/outputs/apk/release/app-release.apk
adb logcat -c
trap 'adb logcat -d > capturas/android-registro.txt' EXIT
adb shell am start -W -n "$app/.MainActivity"
esperar_texto android-inicio "Iniciar sesión|Sign in"
adb shell am force-stop "$app"
adb shell cmd connectivity airplane-mode enable
# El modo avión tarda en cortar la red: si la app se abre antes, carga la página en vez del aviso.
for _ in $(seq 1 30); do
	if adb shell dumpsys connectivity | grep -q "Active default network: none"; then break; fi
	sleep 1
done
adb shell dumpsys connectivity | grep "Active default network: none"
adb shell am start -W -n "$app/.MainActivity"
esperar_texto android-sin-conexion "Sin conexión"
adb shell cmd connectivity airplane-mode disable
! adb logcat -d | grep -A20 "FATAL EXCEPTION"

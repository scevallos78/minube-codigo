#!/usr/bin/env bash
# Escribe una captura en el registro del trabajo, en base64, para verla sin descargar el archivo adjunto.
set -euo pipefail
echo "--- captura $(basename "$1")"
base64 < "$1" | tr -d '\n' | fold -w 4000
echo
echo "--- fin"

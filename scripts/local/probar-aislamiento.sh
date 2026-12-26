#!/usr/bin/env bash
# Pruebas de aislamiento multidominio contra el Supabase local (RLS).
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
case "$DB" in *127.0.0.1*|*localhost*) ;; *) echo "Solo contra una base local" >&2; exit 1;; esac
psql "$DB" -At -v ON_ERROR_STOP=1 -f tests/multidominio/aislamiento-rls.sql | tail -2

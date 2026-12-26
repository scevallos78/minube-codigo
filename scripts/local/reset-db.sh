#!/usr/bin/env bash
# Deja la base local de Supabase vacía (solo el esquema public y lo que crea la migración 0046).
# Solo para desarrollo local: nunca apuntar a una base real.
set -euo pipefail
URL="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
case "$URL" in *127.0.0.1*|*localhost*) ;; *) echo "Solo se permite contra una base local" >&2; exit 1;; esac
PGOPTIONS="-c client_min_messages=warning" psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL'
DROP EVENT TRIGGER IF EXISTS rls_en_tablas_nuevas;
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON SCHEMA public TO postgres;
-- Igual que un proyecto nuevo de Supabase (la migración 0046 luego quita todo a anon).
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
DROP SCHEMA IF EXISTS app CASCADE;
DROP FUNCTION IF EXISTS api_entrada.registrar_entrada(text, text, text, bigint);
DROP POLICY IF EXISTS correo_lectura_por_dominio ON storage.objects;
DROP POLICY IF EXISTS realtime_tema_propio ON realtime.messages;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname='pgmq') THEN
    PERFORM pgmq.drop_queue(q.queue_name) FROM pgmq.list_queues() q;
  END IF;
END $$;
DELETE FROM auth.users;
SQL
echo "Base local reiniciada"

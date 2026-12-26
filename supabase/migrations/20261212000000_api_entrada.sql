-- Solo para `supabase start` en local: PostgREST necesita que exista el esquema expuesto
-- api_entrada al arrancar. Las tablas y funciones las crea el runner de Mailflare
-- (drizzle/migrations-pg/0047_entrada_api.sql).
CREATE SCHEMA IF NOT EXISTS api_entrada;

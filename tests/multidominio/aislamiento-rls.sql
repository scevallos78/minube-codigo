-- Prueba de aislamiento por dominio con Row Level Security (Supabase local).
-- Corre dentro de una transacción que se deshace: no deja datos.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/multidominio/aislamiento-rls.sql
BEGIN;
SET LOCAL client_min_messages = warning;

INSERT INTO users (id, email, password_hash, name, created_at, auth_user_id, role) VALUES
	('t-ana',  'ana@cartelera.digital',  '!supabase-auth', 'Ana',  1, '00000000-0000-4000-8000-00000000000a', 'user'),
	('t-beto', 'beto@minube.biz',        '!supabase-auth', 'Beto', 1, '00000000-0000-4000-8000-00000000000b', 'user'),
	('t-root', 'root@minube.biz',        '!supabase-auth', 'Root', 1, '00000000-0000-4000-8000-00000000000c', 'admin');
INSERT INTO domains (id, user_id, hostname, zone_id, created_at) VALUES
	('t-d1', 't-root', 'cartelera.digital', 'manual', 1),
	('t-d2', 't-root', 'minube.biz',        'manual', 1);
INSERT INTO domain_memberships (id, user_id, domain_id, role) VALUES
	('t-m1', 't-ana',  't-d1', 'admin'),
	('t-m2', 't-beto', 't-d2', 'usuario');
INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES
	('t-b1', 't-ana',  't-d1', 'ana',  1),
	('t-b2', 't-beto', 't-d2', 'beto', 1);
INSERT INTO messages (id, user_id, mailbox_id, domain_id, direction, from_addr, to_addr, created_at) VALUES
	('t-x1', 't-ana',  't-b1', 't-d1', 'inbound', 'a@x.com', 'ana@cartelera.digital', 1),
	('t-x2', 't-beto', 't-b2', 't-d2', 'inbound', 'b@x.com', 'beto@minube.biz', 1);

CREATE FUNCTION pg_temp.como(sub text) RETURNS void LANGUAGE sql AS $$
	SELECT set_config('request.jwt.claims', json_build_object('sub', sub, 'role', 'authenticated')::text, true);
	SELECT set_config('request.jwt.claim.sub', sub, true);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.como(text) TO authenticated;

SET LOCAL ROLE authenticated;

-- Ana administra cartelera.digital: ve su dominio, sus buzones y su correo; nada de minube.biz.
SELECT pg_temp.como('00000000-0000-4000-8000-00000000000a');
DO $$ BEGIN
	ASSERT (SELECT count(*) FROM domains WHERE id LIKE 't-%') = 1, 'Ana debe ver solo 1 dominio';
	ASSERT NOT EXISTS (SELECT 1 FROM domains WHERE id = 't-d2'), 'Ana no debe ver minube.biz';
	ASSERT NOT EXISTS (SELECT 1 FROM mailboxes WHERE id = 't-b2'), 'Ana no debe ver el buzón de Beto';
	ASSERT NOT EXISTS (SELECT 1 FROM messages WHERE id = 't-x2'), 'Ana no debe ver el correo de Beto';
	ASSERT EXISTS (SELECT 1 FROM messages WHERE id = 't-x1'), 'Ana debe ver su propio correo';
END $$;

-- Beto es usuario de minube.biz: solo su correo.
SELECT pg_temp.como('00000000-0000-4000-8000-00000000000b');
DO $$ BEGIN
	ASSERT NOT EXISTS (SELECT 1 FROM messages WHERE id = 't-x1'), 'Beto no debe ver el correo de Ana';
	ASSERT NOT EXISTS (SELECT 1 FROM mailboxes WHERE id = 't-b1'), 'Beto no debe ver el buzón de Ana';
	ASSERT EXISTS (SELECT 1 FROM messages WHERE id = 't-x2'), 'Beto debe ver su propio correo';
END $$;

-- Sin sesión (JWT sin sub conocido): nada.
SELECT pg_temp.como('00000000-0000-4000-8000-0000000000ff');
DO $$ BEGIN
	ASSERT NOT EXISTS (SELECT 1 FROM messages WHERE id LIKE 't-%'), 'Un desconocido no debe ver correo';
	ASSERT NOT EXISTS (SELECT 1 FROM domains WHERE id LIKE 't-%'), 'Un desconocido no debe ver dominios';
END $$;

-- El superadmin ve ambos dominios.
SELECT pg_temp.como('00000000-0000-4000-8000-00000000000c');
DO $$ BEGIN
	ASSERT (SELECT count(*) FROM domains WHERE id LIKE 't-%') = 2, 'El superadmin debe ver los 2 dominios';
END $$;

RESET ROLE;
-- Un buzón nunca recibe en todos los dominios.
DO $$ BEGIN
	BEGIN
		UPDATE mailboxes SET use_all_domains = true WHERE id = 't-b1';
		RAISE EXCEPTION 'use_all_domains = true debió rechazarse';
	EXCEPTION WHEN check_violation THEN NULL;
	END;
END $$;

SELECT 'aislamiento-rls: OK';
ROLLBACK;

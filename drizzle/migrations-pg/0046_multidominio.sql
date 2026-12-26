-- Migración 0046_multidominio (PostgreSQL / Supabase). Fuente: replica/schema.sql (F02).
-- Las partes propias de Supabase (auth, storage, realtime, pgmq) van protegidas para que la misma
-- migración también corra en un PostgreSQL sin Supabase (pruebas con PGlite o Docker).
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
	IF to_regprocedure('auth.uid()') IS NULL THEN
		CREATE SCHEMA IF NOT EXISTS auth;
		CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$
			SELECT nullif(coalesce(current_setting('request.jwt.claim.sub', true), current_setting('request.jwt.claims', true)::jsonb ->> 'sub'), '')::uuid
		$f$;
		GRANT USAGE ON SCHEMA auth TO authenticated;
	END IF;
END $$;
--> statement-breakpoint
-- 1. Esquema privado para funciones de seguridad (no expuesto por la API)
-- ---------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS app;
--> statement-breakpoint
REVOKE ALL ON SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO authenticated, service_role;
--> statement-breakpoint

-- ---------------------------------------------------------------------
-- 2. Usuarios: vínculo con Supabase Auth y dominio principal
-- ---------------------------------------------------------------------
-- users.role ya existe ('admin' | 'user'). Superadmin = role 'admin'.
-- El admin de dominio NO es role 'admin': es una membresía con rol 'admin'.
ALTER TABLE users ADD COLUMN auth_user_id text;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN home_domain_id text REFERENCES domains(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX users_auth_user_idx ON users (auth_user_id) WHERE auth_user_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX users_home_domain_idx ON users (home_domain_id);
--> statement-breakpoint

-- ---------------------------------------------------------------------
-- 3. Membresías (rol por dominio)
-- ---------------------------------------------------------------------
CREATE TABLE domain_memberships (
	id text PRIMARY KEY NOT NULL,
	user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	domain_id text NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
	role text NOT NULL DEFAULT 'usuario' CHECK (role IN ('admin', 'usuario')),
	created_by_user_id text REFERENCES users(id) ON DELETE SET NULL,
	created_at bigint NOT NULL DEFAULT (extract(epoch from now())::bigint)
);
--> statement-breakpoint
CREATE UNIQUE INDEX domain_memberships_user_domain_idx ON domain_memberships (user_id, domain_id);
--> statement-breakpoint
CREATE INDEX domain_memberships_domain_idx ON domain_memberships (domain_id, role);
--> statement-breakpoint

-- ---------------------------------------------------------------------
-- 4. Dominios: nombre normalizado y estado de SendGrid
-- ---------------------------------------------------------------------
-- domains_hostname_idx (único) ya existe; se exige minúsculas y sin punto final
-- para que «Spacio.lat.» y «spacio.lat» no sean dos dominios.
ALTER TABLE domains ADD CONSTRAINT domains_hostname_normalizado
	CHECK (hostname = lower(hostname) AND hostname !~ '\.$' AND hostname ~ '^[a-z0-9.-]+\.[a-z]{2,}$');
--> statement-breakpoint
ALTER TABLE domains ADD COLUMN plan text NOT NULL DEFAULT 'base' CHECK (plan IN ('base', 'pro'));
--> statement-breakpoint
ALTER TABLE domains ADD COLUMN mailbox_quota integer;          -- null = sin límite
--> statement-breakpoint
ALTER TABLE domains ADD COLUMN storage_quota_bytes bigint;     -- null = sin límite
--> statement-breakpoint

-- Proveedor SendGrid: se añade al enum lógico de Mailflare (columna text con CHECK de la app)
-- sending_provider / receiving_provider admitirán 'sendgrid'.

CREATE TABLE sendgrid_domains (
	domain_id text PRIMARY KEY NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
	-- Domain Authentication (/v3/whitelabel/domains)
	sg_domain_auth_id bigint,
	sg_subuser text,                                   -- opcional: subusuario por dominio
	dns_records text NOT NULL DEFAULT '[]',            -- JSON: registros a publicar (MX, CNAME/TXT DKIM, SPF, DMARC)
	auth_valid boolean NOT NULL DEFAULT false,
	-- Inbound Parse (/v3/user/webhooks/parse/settings)
	parse_hostname text,                               -- normalmente el propio dominio
	parse_configured boolean NOT NULL DEFAULT false,
	mx_valid boolean NOT NULL DEFAULT false,
	dmarc_valid boolean NOT NULL DEFAULT false,
	last_checked_at bigint,
	last_error text,
	created_at bigint NOT NULL DEFAULT (extract(epoch from now())::bigint),
	updated_at bigint NOT NULL DEFAULT (extract(epoch from now())::bigint)
);
--> statement-breakpoint
CREATE UNIQUE INDEX sendgrid_domains_parse_hostname_idx ON sendgrid_domains (parse_hostname) WHERE parse_hostname IS NOT NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------
-- 5. Unicidad de direcciones: «no puede existir dos veces el mismo buzón»
-- ---------------------------------------------------------------------
-- Mailflare ya tiene UNIQUE (domain_id, local_part) en mailboxes y en
-- mailbox_aliases POR SEPARADO; la colisión buzón-vs-alias solo la evita el
-- código (domain-addresses.ts), con carrera posible. Esta tabla la cierra en
-- la base de datos: toda dirección viva (buzón o alias) ocupa una fila.
CREATE TABLE mail_addresses (
	domain_id text NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
	local_part text NOT NULL CHECK (local_part = lower(local_part) AND length(local_part) BETWEEN 1 AND 64),
	kind text NOT NULL CHECK (kind IN ('mailbox', 'alias', 'reserved')),
	owner_id text NOT NULL,                            -- mailboxes.id | mailbox_aliases.id | 'system'
	PRIMARY KEY (domain_id, local_part)
);
--> statement-breakpoint
CREATE INDEX mail_addresses_owner_idx ON mail_addresses (owner_id);
--> statement-breakpoint

CREATE FUNCTION app.reservar_direccion() RETURNS trigger AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN
		DELETE FROM mail_addresses WHERE owner_id = OLD.id;
		RETURN OLD;
	END IF;
	IF TG_OP = 'UPDATE' AND (NEW.domain_id IS DISTINCT FROM OLD.domain_id OR NEW.local_part IS DISTINCT FROM OLD.local_part) THEN
		DELETE FROM mail_addresses WHERE owner_id = OLD.id;
	END IF;
	IF TG_OP = 'INSERT' OR NEW.domain_id IS DISTINCT FROM OLD.domain_id OR NEW.local_part IS DISTINCT FROM OLD.local_part THEN
		-- PK (domain_id, local_part) lanza unique_violation si ya existe: la app la traduce a 409 «dirección en uso».
		INSERT INTO mail_addresses (domain_id, local_part, kind, owner_id)
		VALUES (NEW.domain_id, lower(NEW.local_part), CASE TG_TABLE_NAME WHEN 'mailboxes' THEN 'mailbox' ELSE 'alias' END, NEW.id);
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER mailboxes_reservar_direccion AFTER INSERT OR UPDATE OF domain_id, local_part OR DELETE ON mailboxes
FOR EACH ROW EXECUTE FUNCTION app.reservar_direccion();
--> statement-breakpoint
CREATE TRIGGER aliases_reservar_direccion AFTER INSERT OR UPDATE OF domain_id, local_part OR DELETE ON mailbox_aliases
FOR EACH ROW EXECUTE FUNCTION app.reservar_direccion();
--> statement-breakpoint
-- Relleno inicial (si la base ya tenía buzones). Falla a propósito si hay colisiones previas.
INSERT INTO mail_addresses (domain_id, local_part, kind, owner_id)
SELECT domain_id, lower(local_part), 'mailbox', id FROM mailboxes;
--> statement-breakpoint
INSERT INTO mail_addresses (domain_id, local_part, kind, owner_id)
SELECT domain_id, lower(local_part), 'alias', id FROM mailbox_aliases;
--> statement-breakpoint

-- Un buzón de un dominio NO puede recibir en todos los dominios de la instalación
-- (en Mailflare `use_all_domains` = true por defecto: ventas@ recibiría en
-- ventas@<cualquier dominio de cualquier cliente>). En multidominio se prohíbe.
ALTER TABLE mailboxes ALTER COLUMN use_all_domains SET DEFAULT false;
--> statement-breakpoint
UPDATE mailboxes SET use_all_domains = false;
--> statement-breakpoint
ALTER TABLE mailboxes ADD CONSTRAINT mailboxes_sin_todos_los_dominios CHECK (use_all_domains = false);
--> statement-breakpoint

-- Un alias solo puede apuntar a un buzón del MISMO dominio (aislamiento).
CREATE FUNCTION app.alias_mismo_dominio() RETURNS trigger AS $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM mailboxes m WHERE m.id = NEW.mailbox_id AND m.domain_id = NEW.domain_id) THEN
		RAISE EXCEPTION 'El alias % y su buzón deben ser del mismo dominio', NEW.local_part USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER aliases_mismo_dominio BEFORE INSERT OR UPDATE OF mailbox_id, domain_id ON mailbox_aliases
FOR EACH ROW EXECUTE FUNCTION app.alias_mismo_dominio();
--> statement-breakpoint

-- ---------------------------------------------------------------------
-- 6. domain_id desnormalizado en lo que se filtra por dominio
-- ---------------------------------------------------------------------
-- RLS y el panel del admin de dominio filtran por domain_id sin JOIN.
ALTER TABLE messages ADD COLUMN domain_id text REFERENCES domains(id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE drive_items ADD COLUMN domain_id text REFERENCES domains(id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE calendar_events ADD COLUMN domain_id text REFERENCES domains(id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE booking_events ADD COLUMN domain_id text REFERENCES domains(id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE outbound_jobs ADD COLUMN domain_id text REFERENCES domains(id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE audit_logs ADD COLUMN domain_id text REFERENCES domains(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX messages_domain_created_idx ON messages (domain_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX drive_items_domain_idx ON drive_items (domain_id);
--> statement-breakpoint
CREATE INDEX calendar_events_domain_idx ON calendar_events (domain_id);
--> statement-breakpoint
CREATE INDEX booking_events_domain_idx ON booking_events (domain_id);
--> statement-breakpoint
CREATE INDEX outbound_jobs_domain_idx ON outbound_jobs (domain_id, status);
--> statement-breakpoint
CREATE INDEX audit_logs_domain_created_idx ON audit_logs (domain_id, created_at DESC);
--> statement-breakpoint

-- Relleno automático: mensajes por su buzón; lo demás por el dominio principal del usuario.
CREATE FUNCTION app.fijar_dominio_por_buzon() RETURNS trigger AS $$
BEGIN
	IF NEW.domain_id IS NULL AND NEW.mailbox_id IS NOT NULL THEN
		SELECT domain_id INTO NEW.domain_id FROM mailboxes WHERE id = NEW.mailbox_id;
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER messages_fijar_dominio BEFORE INSERT OR UPDATE OF mailbox_id ON messages
FOR EACH ROW EXECUTE FUNCTION app.fijar_dominio_por_buzon();
--> statement-breakpoint
CREATE FUNCTION app.fijar_dominio_por_usuario() RETURNS trigger AS $$
DECLARE dueno text;
BEGIN
	IF NEW.domain_id IS NULL THEN
		-- to_jsonb: PL/pgSQL no admite NEW.owner_id en tablas sin esa columna, aunque la rama no se use.
		dueno := CASE TG_TABLE_NAME
			WHEN 'drive_items' THEN to_jsonb(NEW)->>'owner_id'
			ELSE to_jsonb(NEW)->>'user_id' END;
		SELECT home_domain_id INTO NEW.domain_id FROM users WHERE id = dueno;
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER drive_items_fijar_dominio BEFORE INSERT ON drive_items
FOR EACH ROW EXECUTE FUNCTION app.fijar_dominio_por_usuario();
--> statement-breakpoint
CREATE TRIGGER calendar_events_fijar_dominio BEFORE INSERT ON calendar_events
FOR EACH ROW EXECUTE FUNCTION app.fijar_dominio_por_usuario();
--> statement-breakpoint
CREATE TRIGGER outbound_jobs_fijar_dominio BEFORE INSERT ON outbound_jobs
FOR EACH ROW EXECUTE FUNCTION app.fijar_dominio_por_usuario();
--> statement-breakpoint
CREATE FUNCTION app.fijar_dominio_por_anfitrion() RETURNS trigger AS $$
BEGIN
	IF NEW.domain_id IS NULL THEN
		SELECT home_domain_id INTO NEW.domain_id FROM users WHERE id = NEW.host_id;
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- bookings: su domain_id, trigger y restricción de solape están en la migración 0002_multidominio de la app Reservas
-- (la tabla la crea esa app después del núcleo). booking_events: la app fija domain_id del dueño al crear.

-- Reservas: dos invitados no pueden ganar el mismo hueco del mismo anfitrión.
-- Mailflare lo resuelve con un INSERT condicional y avisa que en PostgreSQL
-- «dos reservas simultáneas podrían pasar». Aquí lo garantiza la base.

-- ---------------------------------------------------------------------
-- 7. Entrada de correo: idempotencia del webhook de SendGrid
-- ---------------------------------------------------------------------
-- SendGrid reintenta los POST con 5xx hasta 3 días: el mismo correo puede
-- llegar varias veces. La clave es el hash del cuerpo crudo firmado.
CREATE TABLE inbound_deliveries (
	id text PRIMARY KEY NOT NULL,
	body_sha256 text NOT NULL,
	storage_key text NOT NULL,                         -- objeto en el bucket `correo` (crudo multipart)
	envelope_to text NOT NULL,                         -- JSON del campo envelope.to
	size_bytes bigint NOT NULL,
	status text NOT NULL DEFAULT 'recibido' CHECK (status IN ('recibido', 'procesando', 'entregado', 'rechazado', 'fallido')),
	attempts integer NOT NULL DEFAULT 0,
	last_error text,
	received_at bigint NOT NULL DEFAULT (extract(epoch from now())::bigint),
	processed_at bigint
);
--> statement-breakpoint
CREATE UNIQUE INDEX inbound_deliveries_body_idx ON inbound_deliveries (body_sha256);
--> statement-breakpoint
CREATE INDEX inbound_deliveries_status_idx ON inbound_deliveries (status, received_at);
--> statement-breakpoint
-- Un mismo Message-ID no se guarda dos veces en el mismo buzón (reintentos que cambian el cuerpo).
CREATE UNIQUE INDEX messages_mailbox_provider_id_inbound_idx ON messages (mailbox_id, provider_message_id)
	WHERE direction = 'inbound' AND provider_message_id IS NOT NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------
-- 8. Push nativo: añadir FCM (Android) a la tabla de Mailflare (solo APNs)
-- ---------------------------------------------------------------------
-- push_devices.platform es text con enum lógico ['apns']; pasa a ['apns','fcm'].
ALTER TABLE push_devices ADD CONSTRAINT push_devices_platform_valida CHECK (platform IN ('apns', 'fcm'));
--> statement-breakpoint

-- ---------------------------------------------------------------------
-- 9. Colas (Supabase Queues = pgmq)
-- ---------------------------------------------------------------------
-- correo_entrante {delivery_id} · correo_saliente {outbound_job_id} · tareas (webhooks, importaciones, IA, DNS)
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pgmq') THEN
		CREATE EXTENSION IF NOT EXISTS pgmq;
		EXECUTE 'SELECT pgmq.create(''correo_entrante'')';
		EXECUTE 'SELECT pgmq.create(''correo_saliente'')';
		EXECUTE 'SELECT pgmq.create(''tareas'')';
	END IF;
END $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------
-- 10. Funciones de autorización (usadas por RLS)
-- ---------------------------------------------------------------------
-- auth.uid() es el id de Supabase Auth; users.auth_user_id lo enlaza.
CREATE FUNCTION app.usuario_actual() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
	SELECT id FROM users WHERE auth_user_id = auth.uid()::text AND disabled = false AND deleted_at IS NULL
$$;
--> statement-breakpoint
CREATE FUNCTION app.es_superadmin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
	SELECT EXISTS (SELECT 1 FROM users WHERE id = app.usuario_actual() AND role = 'admin')
$$;
--> statement-breakpoint
CREATE FUNCTION app.es_admin_de(d text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
	SELECT app.es_superadmin() OR EXISTS (
		SELECT 1 FROM domain_memberships WHERE user_id = app.usuario_actual() AND domain_id = d AND role = 'admin')
$$;
--> statement-breakpoint
CREATE FUNCTION app.es_miembro_de(d text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
	SELECT app.es_superadmin() OR EXISTS (
		SELECT 1 FROM domain_memberships WHERE user_id = app.usuario_actual() AND domain_id = d)
$$;
--> statement-breakpoint
CREATE FUNCTION app.puede_leer_buzon(b text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
	SELECT EXISTS (SELECT 1 FROM mailboxes WHERE id = b AND user_id = app.usuario_actual())
	    OR EXISTS (SELECT 1 FROM mailbox_access WHERE mailbox_id = b AND user_id = app.usuario_actual())
$$;
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.usuario_actual(), app.es_superadmin(), app.es_admin_de(text), app.es_miembro_de(text), app.puede_leer_buzon(text) TO authenticated;
--> statement-breakpoint

-- ---------------------------------------------------------------------
-- 11. RLS: cerrado por defecto en TODAS las tablas de `public`
-- ---------------------------------------------------------------------
-- El servidor (Vercel) entra con una conexión de servicio que omite RLS y
-- aplica las reglas en su capa de datos (como Mailflare). RLS es la segunda
-- barrera para todo lo que llegue con un JWT de usuario: Data API, Realtime,
-- Storage y las apps móviles. Sin política = sin acceso.
DO $$
DECLARE t record;
BEGIN
	FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
		EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
		EXECUTE format('REVOKE ALL ON public.%I FROM anon', t.tablename);
	END LOOP;
END $$;
--> statement-breakpoint
-- Tablas futuras: también cerradas (Mailflare crea tablas en migraciones posteriores).
CREATE FUNCTION app.rls_en_tablas_nuevas() RETURNS event_trigger AS $$
DECLARE obj record;
BEGIN
	FOR obj IN SELECT * FROM pg_event_trigger_ddl_commands() WHERE command_tag = 'CREATE TABLE' AND schema_name = 'public' LOOP
		EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', obj.object_identity);
	END LOOP;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DO $$
BEGIN
	CREATE EVENT TRIGGER rls_en_tablas_nuevas ON ddl_command_end WHEN TAG IN ('CREATE TABLE')
	EXECUTE FUNCTION app.rls_en_tablas_nuevas();
EXCEPTION WHEN insufficient_privilege THEN
	RAISE NOTICE 'Sin permiso para crear el event trigger: las tablas nuevas deben activar RLS en su migración';
END $$;
--> statement-breakpoint

-- Políticas de lectura para clientes con JWT (escrituras: solo por el servidor).
CREATE POLICY dominios_select ON domains FOR SELECT TO authenticated
	USING (app.es_miembro_de(id));
--> statement-breakpoint
CREATE POLICY membresias_select ON domain_memberships FOR SELECT TO authenticated
	USING (user_id = app.usuario_actual() OR app.es_admin_de(domain_id));
--> statement-breakpoint
CREATE POLICY buzones_select ON mailboxes FOR SELECT TO authenticated
	USING (app.puede_leer_buzon(id) OR app.es_admin_de(domain_id));
--> statement-breakpoint
CREATE POLICY usuarios_select ON users FOR SELECT TO authenticated
	USING (id = app.usuario_actual() OR (home_domain_id IS NOT NULL AND app.es_admin_de(home_domain_id)));
--> statement-breakpoint
-- Mensajes: solo quien tiene el buzón. El admin de dominio NO lee correo ajeno
-- (administra buzones, no los abre); el superadmin tampoco por RLS.
CREATE POLICY mensajes_select ON messages FOR SELECT TO authenticated
	USING (mailbox_id IS NOT NULL AND app.puede_leer_buzon(mailbox_id));
--> statement-breakpoint
CREATE POLICY adjuntos_select ON message_attachments FOR SELECT TO authenticated
	USING (EXISTS (SELECT 1 FROM messages m WHERE m.id = message_id AND app.puede_leer_buzon(m.mailbox_id)));
--> statement-breakpoint
CREATE POLICY eventos_select ON calendar_events FOR SELECT TO authenticated
	USING (user_id = app.usuario_actual());
--> statement-breakpoint
CREATE POLICY archivos_select ON drive_items FOR SELECT TO authenticated
	USING (owner_id = app.usuario_actual()
	    OR EXISTS (SELECT 1 FROM drive_shares s WHERE s.item_id = id AND s.user_id = app.usuario_actual()));
--> statement-breakpoint
CREATE POLICY auditoria_select ON audit_logs FOR SELECT TO authenticated
	USING (domain_id IS NOT NULL AND app.es_admin_de(domain_id));
--> statement-breakpoint

-- ---------------------------------------------------------------------
-- 12. Storage: bucket privado `correo`, rutas <domain_id>/<tipo>/<id>
-- ---------------------------------------------------------------------
-- Mailflare guarda claves tipo raw/<id>.eml, attachments/<id>, drive/<id>.
-- En el fork el adaptador antepone <domain_id>/ a toda clave (ver architecture.md).
DO $$
BEGIN
	IF to_regclass('storage.buckets') IS NOT NULL THEN
		INSERT INTO storage.buckets (id, name, public, file_size_limit)
		VALUES ('correo', 'correo', false, 104857600)      -- 100 MB, el tope de adjuntos de Mailflare
		ON CONFLICT (id) DO NOTHING;
		EXECUTE $p$CREATE POLICY correo_lectura_por_dominio ON storage.objects FOR SELECT TO authenticated
			USING (bucket_id = 'correo' AND app.es_miembro_de((storage.foldername(name))[1]))$p$;
	END IF;
END $$;
--> statement-breakpoint
-- Nota: la descarga real va por URL firmada que emite el servidor tras su
-- propia comprobación; esta política solo evita que un JWT válido de un
-- dominio liste o lea objetos de otro dominio.

-- ---------------------------------------------------------------------
-- 13. Realtime: canales privados por usuario
-- ---------------------------------------------------------------------
-- El servidor emite «hay cambios, revisión N» al tema user:<users.id>; el
-- cliente vuelve a pedir la lista por la API. No viaja contenido del correo.
DO $$
BEGIN
	IF to_regclass('realtime.messages') IS NOT NULL THEN
		EXECUTE $p$CREATE POLICY realtime_tema_propio ON realtime.messages FOR SELECT TO authenticated
			USING (realtime.topic() = 'user:' || app.usuario_actual())$p$;
	END IF;
END $$;
--> statement-breakpoint

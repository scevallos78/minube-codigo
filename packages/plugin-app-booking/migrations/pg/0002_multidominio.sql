-- Multidominio (fork): domain_id en bookings y garantía de que dos invitados no ganan el mismo hueco.
-- La función app.fijar_dominio_por_anfitrion la crea la migración núcleo 0046_multidominio.
ALTER TABLE bookings ADD COLUMN domain_id text REFERENCES domains(id) ON DELETE CASCADE;
--> statement-breakpoint
CREATE INDEX bookings_domain_idx ON bookings (domain_id);
--> statement-breakpoint
CREATE TRIGGER bookings_fijar_dominio BEFORE INSERT ON bookings
FOR EACH ROW EXECUTE FUNCTION app.fijar_dominio_por_anfitrion();
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'btree_gist') THEN
		CREATE EXTENSION IF NOT EXISTS btree_gist;
		EXECUTE 'ALTER TABLE bookings ADD CONSTRAINT bookings_sin_solape EXCLUDE USING gist (host_id WITH =, int8range(starts_at, ends_at) WITH &&) WHERE (status = ''confirmed'')';
	END IF;
END $$;
--> statement-breakpoint
ALTER TABLE bookings ADD CONSTRAINT bookings_duracion_positiva CHECK (ends_at > starts_at);
--> statement-breakpoint

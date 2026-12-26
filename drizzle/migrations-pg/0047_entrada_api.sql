-- Multidominio: única puerta de escritura de la Edge Function `entrada` (SendGrid Inbound Parse).
-- Esquema propio para poder exponerlo en la Data API sin exponer `public`. Solo service_role
-- puede ejecutar la función; anon y authenticated no.
CREATE SCHEMA IF NOT EXISTS api_entrada;
--> statement-breakpoint
REVOKE ALL ON SCHEMA api_entrada FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA api_entrada TO service_role;
--> statement-breakpoint
CREATE FUNCTION api_entrada.registrar_entrada(p_id text, p_hash text, p_key text, p_size bigint)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE nuevo text;
BEGIN
	INSERT INTO inbound_deliveries (id, body_sha256, storage_key, envelope_to, size_bytes)
	VALUES (p_id, p_hash, p_key, '[]', p_size)
	ON CONFLICT (body_sha256) DO NOTHING
	RETURNING id INTO nuevo;
	IF nuevo IS NULL THEN
		RETURN false;
	END IF;
	IF to_regnamespace('pgmq') IS NOT NULL THEN
		EXECUTE 'SELECT pgmq.send($1, $2)' USING 'correo_entrante', jsonb_build_object('delivery_id', p_id);
	END IF;
	RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION api_entrada.registrar_entrada(text, text, text, bigint) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION api_entrada.registrar_entrada(text, text, text, bigint) TO service_role;

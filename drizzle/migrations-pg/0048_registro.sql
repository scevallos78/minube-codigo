-- minube.biz: alta pública desde app.minube.biz/registro. Guarda el plan elegido y la prueba de
-- 30 días de cada dominio. Todavía sin pasarela de pago: el estado solo pasa de 'prueba' a 'activo'
-- cuando exista el cobro (Zona Roja). La app escribe con su rol; los clientes no la leen directo.
CREATE TABLE domain_subscriptions (
	domain_id text PRIMARY KEY NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
	plan text NOT NULL CHECK (plan IN ('equipo', 'empresa', 'agencia')),
	billing_period text NOT NULL DEFAULT 'mensual' CHECK (billing_period IN ('mensual', 'anual')),
	status text NOT NULL DEFAULT 'prueba' CHECK (status IN ('prueba', 'activo', 'solo_lectura', 'cancelado')),
	trial_ends_at bigint NOT NULL,
	signup_user_id text REFERENCES users(id) ON DELETE SET NULL,
	created_at bigint NOT NULL DEFAULT (extract(epoch from now())::bigint),
	updated_at bigint NOT NULL DEFAULT (extract(epoch from now())::bigint)
);
--> statement-breakpoint
ALTER TABLE domain_subscriptions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY suscripciones_select ON domain_subscriptions FOR SELECT TO authenticated
	USING (app.es_admin_de(domain_id));

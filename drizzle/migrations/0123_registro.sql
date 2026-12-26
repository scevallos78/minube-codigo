-- minube.biz: plan y prueba de 30 días de cada dominio dado de alta desde /registro.
CREATE TABLE `domain_subscriptions` (
	`domain_id` text PRIMARY KEY NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
	`plan` text NOT NULL,
	`billing_period` text DEFAULT 'mensual' NOT NULL,
	`status` text DEFAULT 'prueba' NOT NULL,
	`trial_ends_at` integer NOT NULL,
	`signup_user_id` text REFERENCES users(id) ON DELETE SET NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);

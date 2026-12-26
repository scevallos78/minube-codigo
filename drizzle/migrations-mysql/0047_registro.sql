-- minube.biz: plan y prueba de 30 días de cada dominio dado de alta desde /registro.
CREATE TABLE `domain_subscriptions` (
	`domain_id` varchar(191) PRIMARY KEY NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
	`plan` varchar(20) NOT NULL,
	`billing_period` varchar(20) DEFAULT 'mensual' NOT NULL,
	`status` varchar(20) DEFAULT 'prueba' NOT NULL,
	`trial_ends_at` bigint NOT NULL,
	`signup_user_id` varchar(191) REFERENCES users(id) ON DELETE SET NULL,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL
);

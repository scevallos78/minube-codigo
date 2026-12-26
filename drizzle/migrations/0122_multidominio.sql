-- Multidominio (fork). El fork usa solo PostgreSQL (drizzle/migrations-pg/0046_multidominio.sql, con
-- triggers, RLS y colas). Esta versión SQLite solo crea las mismas columnas y tablas para que las
-- pruebas de Mailflare, que corren sobre SQLite, sigan teniendo el esquema completo.
ALTER TABLE `users` ADD `auth_user_id` text;
--> statement-breakpoint
ALTER TABLE `users` ADD `home_domain_id` text REFERENCES domains(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `users_auth_user_idx` ON `users` (`auth_user_id`) WHERE `auth_user_id` IS NOT NULL;
--> statement-breakpoint
ALTER TABLE `messages` ADD `domain_id` text REFERENCES domains(id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `domain_id` text REFERENCES domains(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE TABLE `domain_memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	`domain_id` text NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
	`role` text DEFAULT 'usuario' NOT NULL,
	`created_by_user_id` text REFERENCES users(id) ON DELETE SET NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `domain_memberships_user_domain_idx` ON `domain_memberships` (`user_id`,`domain_id`);
--> statement-breakpoint
CREATE INDEX `domain_memberships_domain_idx` ON `domain_memberships` (`domain_id`,`role`);
--> statement-breakpoint
CREATE TABLE `sendgrid_domains` (
	`domain_id` text PRIMARY KEY NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
	`sg_domain_auth_id` integer,
	`sg_subuser` text,
	`dns_records` text DEFAULT '[]' NOT NULL,
	`auth_valid` integer DEFAULT false NOT NULL,
	`parse_hostname` text,
	`parse_configured` integer DEFAULT false NOT NULL,
	`mx_valid` integer DEFAULT false NOT NULL,
	`dmarc_valid` integer DEFAULT false NOT NULL,
	`last_checked_at` integer,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mail_addresses` (
	`domain_id` text NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
	`local_part` text NOT NULL,
	`kind` text NOT NULL,
	`owner_id` text NOT NULL,
	PRIMARY KEY (`domain_id`, `local_part`)
);
--> statement-breakpoint
CREATE TABLE `inbound_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`body_sha256` text NOT NULL,
	`storage_key` text NOT NULL,
	`envelope_to` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`status` text DEFAULT 'recibido' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`received_at` integer NOT NULL,
	`processed_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `inbound_deliveries_body_idx` ON `inbound_deliveries` (`body_sha256`);

-- Archivo de correos (estilo Google Vault): copia permanente de todo correo que se borra, venga de donde venga
-- el borrado (la persona, la papelera, un buzón, una cuenta o un dominio). Lo escriben SOLO estos triggers; las
-- tablas no tienen claves foráneas a propósito, para que nada las borre en cascada. Los borradores y las
-- plantillas no se archivan: nunca fueron correo. Los archivos los protege src/lib/mail-archive/retention.ts.
CREATE TABLE `mail_archive_mailboxes` (
	`mailbox_id` text PRIMARY KEY NOT NULL,
	`domain_id` text,
	`address` text NOT NULL,
	`type` text NOT NULL,
	`owner_user_id` text,
	`owner_name` text,
	`owner_email` text,
	`created_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE TABLE `mail_archive` (
	`id` text PRIMARY KEY NOT NULL,
	`mailbox_id` text,
	`user_id` text NOT NULL,
	`domain_id` text,
	`direction` text NOT NULL,
	`provider_message_id` text,
	`thread_id` text,
	`from_addr` text NOT NULL,
	`to_addr` text NOT NULL,
	`cc_addr` text,
	`bcc_addr` text,
	`reply_to` text,
	`subject` text,
	`snippet` text,
	`text_body` text,
	`html_body` text,
	`raw_r2_key` text,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`deleted_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mail_archive_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`filename` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`disposition` text NOT NULL,
	`content_id` text,
	`r2_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`deleted_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mail_archive_created_idx` ON `mail_archive` (`created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `mail_archive_mailbox_idx` ON `mail_archive` (`mailbox_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX `mail_archive_raw_key_idx` ON `mail_archive` (`raw_r2_key`);
--> statement-breakpoint
CREATE INDEX `mail_archive_attachments_message_idx` ON `mail_archive_attachments` (`message_id`);
--> statement-breakpoint
CREATE INDEX `mail_archive_attachments_key_idx` ON `mail_archive_attachments` (`r2_key`);
--> statement-breakpoint
INSERT INTO mail_archive_mailboxes (mailbox_id, domain_id, address, type, owner_user_id, owner_name, owner_email, created_at)
SELECT m.id, m.domain_id, m.local_part || '@' || d.hostname, m.type, m.user_id, u.name, u.email, m.created_at FROM mailboxes m JOIN domains d ON d.id = m.domain_id LEFT JOIN users u ON u.id = m.user_id;
--> statement-breakpoint
CREATE TRIGGER messages_archivar_bd BEFORE DELETE ON messages WHEN OLD.private_draft = 0 AND OLD.status NOT IN ('draft', 'template')
BEGIN
	INSERT INTO mail_archive (id, mailbox_id, user_id, domain_id, direction, provider_message_id, thread_id, from_addr, to_addr, cc_addr, bcc_addr, reply_to, subject, snippet, text_body, html_body, raw_r2_key, status, created_at, deleted_at)
	SELECT OLD.id, OLD.mailbox_id, OLD.user_id, OLD.domain_id, OLD.direction, OLD.provider_message_id, OLD.thread_id, OLD.from_addr, OLD.to_addr, OLD.cc_addr, OLD.bcc_addr, OLD.reply_to, OLD.subject, OLD.snippet, OLD.text_body, OLD.html_body, OLD.raw_r2_key, OLD.status, OLD.created_at, unixepoch() WHERE true
	ON CONFLICT (id) DO UPDATE SET mailbox_id = coalesce(excluded.mailbox_id, mail_archive.mailbox_id), status = excluded.status, deleted_at = excluded.deleted_at;
	INSERT INTO mail_archive_attachments (id, message_id, filename, content_type, size, disposition, content_id, r2_key, created_at, deleted_at)
	SELECT a.id, a.message_id, a.filename, a.content_type, a.size, a.disposition, a.content_id, a.r2_key, a.created_at, unixepoch() FROM message_attachments a WHERE a.message_id = OLD.id ON CONFLICT (id) DO NOTHING;
END;
--> statement-breakpoint
CREATE TRIGGER messages_archivar_sin_buzon AFTER UPDATE OF mailbox_id ON messages WHEN OLD.mailbox_id IS NOT NULL AND NEW.mailbox_id IS NULL AND OLD.private_draft = 0 AND OLD.status NOT IN ('draft', 'template')
BEGIN
	INSERT INTO mail_archive (id, mailbox_id, user_id, domain_id, direction, provider_message_id, thread_id, from_addr, to_addr, cc_addr, bcc_addr, reply_to, subject, snippet, text_body, html_body, raw_r2_key, status, created_at, deleted_at)
	SELECT OLD.id, OLD.mailbox_id, OLD.user_id, OLD.domain_id, OLD.direction, OLD.provider_message_id, OLD.thread_id, OLD.from_addr, OLD.to_addr, OLD.cc_addr, OLD.bcc_addr, OLD.reply_to, OLD.subject, OLD.snippet, OLD.text_body, OLD.html_body, OLD.raw_r2_key, OLD.status, OLD.created_at, unixepoch() WHERE true
	ON CONFLICT (id) DO UPDATE SET mailbox_id = coalesce(excluded.mailbox_id, mail_archive.mailbox_id), status = excluded.status, deleted_at = excluded.deleted_at;
	INSERT INTO mail_archive_attachments (id, message_id, filename, content_type, size, disposition, content_id, r2_key, created_at, deleted_at)
	SELECT a.id, a.message_id, a.filename, a.content_type, a.size, a.disposition, a.content_id, a.r2_key, a.created_at, unixepoch() FROM message_attachments a WHERE a.message_id = OLD.id ON CONFLICT (id) DO NOTHING;
END;
--> statement-breakpoint
CREATE TRIGGER message_attachments_archivar_bd BEFORE DELETE ON message_attachments
BEGIN
	INSERT INTO mail_archive_attachments (id, message_id, filename, content_type, size, disposition, content_id, r2_key, created_at, deleted_at)
	SELECT OLD.id, OLD.message_id, OLD.filename, OLD.content_type, OLD.size, OLD.disposition, OLD.content_id, OLD.r2_key, OLD.created_at, unixepoch() FROM messages m WHERE m.id = OLD.message_id AND m.private_draft = 0 AND m.status NOT IN ('draft', 'template') ON CONFLICT (id) DO NOTHING;
END;
--> statement-breakpoint
CREATE TRIGGER mailboxes_archivar_ai AFTER INSERT ON mailboxes
BEGIN
	INSERT INTO mail_archive_mailboxes (mailbox_id, domain_id, address, type, owner_user_id, owner_name, owner_email, created_at)
SELECT m.id, m.domain_id, m.local_part || '@' || d.hostname, m.type, m.user_id, u.name, u.email, m.created_at FROM mailboxes m JOIN domains d ON d.id = m.domain_id LEFT JOIN users u ON u.id = m.user_id WHERE m.id = NEW.id
	ON CONFLICT (mailbox_id) DO UPDATE SET domain_id = excluded.domain_id, address = excluded.address, type = excluded.type, owner_user_id = excluded.owner_user_id, owner_name = excluded.owner_name, owner_email = excluded.owner_email, deleted_at = NULL;
END;
--> statement-breakpoint
CREATE TRIGGER mailboxes_archivar_au AFTER UPDATE OF user_id, domain_id, local_part, type ON mailboxes
BEGIN
	INSERT INTO mail_archive_mailboxes (mailbox_id, domain_id, address, type, owner_user_id, owner_name, owner_email, created_at)
SELECT m.id, m.domain_id, m.local_part || '@' || d.hostname, m.type, m.user_id, u.name, u.email, m.created_at FROM mailboxes m JOIN domains d ON d.id = m.domain_id LEFT JOIN users u ON u.id = m.user_id WHERE m.id = NEW.id
	ON CONFLICT (mailbox_id) DO UPDATE SET domain_id = excluded.domain_id, address = excluded.address, type = excluded.type, owner_user_id = excluded.owner_user_id, owner_name = excluded.owner_name, owner_email = excluded.owner_email, deleted_at = NULL;
END;
--> statement-breakpoint
CREATE TRIGGER mailboxes_archivar_ad AFTER DELETE ON mailboxes
BEGIN
	UPDATE mail_archive_mailboxes SET deleted_at = unixepoch() WHERE mailbox_id = OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER users_archivar_dueno AFTER UPDATE OF name, email ON users
BEGIN
	UPDATE mail_archive_mailboxes SET owner_name = NEW.name, owner_email = NEW.email WHERE owner_user_id = NEW.id;
END;

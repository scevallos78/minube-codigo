-- Archivo de correos (estilo Google Vault): copia permanente de todo correo que se borra, venga de donde venga
-- el borrado (la persona, la papelera, un buzón, una cuenta o un dominio). Lo escriben SOLO estos triggers; las
-- tablas no tienen claves foráneas a propósito, para que nada las borre en cascada. Los borradores y las
-- plantillas no se archivan: nunca fueron correo. Los archivos los protege src/lib/mail-archive/retention.ts.
CREATE TABLE `mail_archive_mailboxes` (
	`mailbox_id` varchar(191) PRIMARY KEY NOT NULL,
	`domain_id` varchar(191),
	`address` varchar(512) NOT NULL,
	`type` longtext NOT NULL,
	`owner_user_id` varchar(191),
	`owner_name` longtext,
	`owner_email` longtext,
	`created_at` bigint NOT NULL,
	`deleted_at` bigint
);
--> statement-breakpoint
CREATE TABLE `mail_archive` (
	`id` varchar(191) PRIMARY KEY NOT NULL,
	`mailbox_id` varchar(191),
	`user_id` varchar(191) NOT NULL,
	`domain_id` varchar(191),
	`direction` longtext NOT NULL,
	`provider_message_id` longtext,
	`thread_id` longtext,
	`from_addr` longtext NOT NULL,
	`to_addr` longtext NOT NULL,
	`cc_addr` longtext,
	`bcc_addr` longtext,
	`reply_to` longtext,
	`subject` longtext,
	`snippet` longtext,
	`text_body` longtext,
	`html_body` longtext,
	`raw_r2_key` varchar(512),
	`status` longtext NOT NULL,
	`created_at` bigint NOT NULL,
	`deleted_at` bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mail_archive_attachments` (
	`id` varchar(191) PRIMARY KEY NOT NULL,
	`message_id` varchar(191) NOT NULL,
	`filename` longtext NOT NULL,
	`content_type` longtext NOT NULL,
	`size` bigint NOT NULL,
	`disposition` longtext NOT NULL,
	`content_id` longtext,
	`r2_key` varchar(512) NOT NULL,
	`created_at` bigint NOT NULL,
	`deleted_at` bigint NOT NULL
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
SELECT m.id, m.domain_id, concat(m.local_part, '@', d.hostname), m.type, m.user_id, u.name, u.email, m.created_at FROM mailboxes m JOIN domains d ON d.id = m.domain_id LEFT JOIN users u ON u.id = m.user_id;
--> statement-breakpoint
CREATE TRIGGER messages_archivar_bd BEFORE DELETE ON messages FOR EACH ROW
BEGIN
	IF NOT OLD.private_draft AND OLD.status NOT IN ('draft', 'template') THEN
	INSERT INTO mail_archive (id, mailbox_id, user_id, domain_id, direction, provider_message_id, thread_id, from_addr, to_addr, cc_addr, bcc_addr, reply_to, subject, snippet, text_body, html_body, raw_r2_key, status, created_at, deleted_at)
	SELECT OLD.id, OLD.mailbox_id, OLD.user_id, OLD.domain_id, OLD.direction, OLD.provider_message_id, OLD.thread_id, OLD.from_addr, OLD.to_addr, OLD.cc_addr, OLD.bcc_addr, OLD.reply_to, OLD.subject, OLD.snippet, OLD.text_body, OLD.html_body, OLD.raw_r2_key, OLD.status, OLD.created_at, unix_timestamp()
	ON DUPLICATE KEY UPDATE mailbox_id = coalesce(values(mailbox_id), mail_archive.mailbox_id), status = values(status), deleted_at = values(deleted_at);
	INSERT IGNORE INTO mail_archive_attachments (id, message_id, filename, content_type, size, disposition, content_id, r2_key, created_at, deleted_at)
	SELECT a.id, a.message_id, a.filename, a.content_type, a.size, a.disposition, a.content_id, a.r2_key, a.created_at, unix_timestamp() FROM message_attachments a WHERE a.message_id = OLD.id;
	END IF;
END;
--> statement-breakpoint
CREATE TRIGGER message_attachments_archivar_bd BEFORE DELETE ON message_attachments FOR EACH ROW
BEGIN
	INSERT IGNORE INTO mail_archive_attachments (id, message_id, filename, content_type, size, disposition, content_id, r2_key, created_at, deleted_at)
	SELECT OLD.id, OLD.message_id, OLD.filename, OLD.content_type, OLD.size, OLD.disposition, OLD.content_id, OLD.r2_key, OLD.created_at, unix_timestamp() FROM messages m WHERE m.id = OLD.message_id AND NOT m.private_draft AND m.status NOT IN ('draft', 'template');
END;
--> statement-breakpoint
CREATE TRIGGER mailboxes_archivar_ai AFTER INSERT ON mailboxes FOR EACH ROW
BEGIN
	INSERT INTO mail_archive_mailboxes (mailbox_id, domain_id, address, type, owner_user_id, owner_name, owner_email, created_at)
SELECT m.id, m.domain_id, concat(m.local_part, '@', d.hostname), m.type, m.user_id, u.name, u.email, m.created_at FROM mailboxes m JOIN domains d ON d.id = m.domain_id LEFT JOIN users u ON u.id = m.user_id WHERE m.id = NEW.id
	ON DUPLICATE KEY UPDATE domain_id = values(domain_id), address = values(address), type = values(type), owner_user_id = values(owner_user_id), owner_name = values(owner_name), owner_email = values(owner_email), deleted_at = NULL;
END;
--> statement-breakpoint
CREATE TRIGGER mailboxes_archivar_au AFTER UPDATE ON mailboxes FOR EACH ROW
BEGIN
	INSERT INTO mail_archive_mailboxes (mailbox_id, domain_id, address, type, owner_user_id, owner_name, owner_email, created_at)
SELECT m.id, m.domain_id, concat(m.local_part, '@', d.hostname), m.type, m.user_id, u.name, u.email, m.created_at FROM mailboxes m JOIN domains d ON d.id = m.domain_id LEFT JOIN users u ON u.id = m.user_id WHERE m.id = NEW.id
	ON DUPLICATE KEY UPDATE domain_id = values(domain_id), address = values(address), type = values(type), owner_user_id = values(owner_user_id), owner_name = values(owner_name), owner_email = values(owner_email), deleted_at = NULL;
END;
--> statement-breakpoint
-- MySQL no dispara triggers en los borrados en cascada, así que buzón, cuenta y dominio archivan lo suyo antes.
CREATE TRIGGER mailboxes_archivar_bd BEFORE DELETE ON mailboxes FOR EACH ROW
BEGIN
	INSERT INTO mail_archive (id, mailbox_id, user_id, domain_id, direction, provider_message_id, thread_id, from_addr, to_addr, cc_addr, bcc_addr, reply_to, subject, snippet, text_body, html_body, raw_r2_key, status, created_at, deleted_at)
	SELECT m.id, m.mailbox_id, m.user_id, m.domain_id, m.direction, m.provider_message_id, m.thread_id, m.from_addr, m.to_addr, m.cc_addr, m.bcc_addr, m.reply_to, m.subject, m.snippet, m.text_body, m.html_body, m.raw_r2_key, m.status, m.created_at, unix_timestamp() FROM messages m WHERE m.mailbox_id = OLD.id AND NOT m.private_draft AND m.status NOT IN ('draft', 'template')
	ON DUPLICATE KEY UPDATE mailbox_id = coalesce(values(mailbox_id), mail_archive.mailbox_id), status = values(status), deleted_at = values(deleted_at);
	INSERT IGNORE INTO mail_archive_attachments (id, message_id, filename, content_type, size, disposition, content_id, r2_key, created_at, deleted_at)
	SELECT a.id, a.message_id, a.filename, a.content_type, a.size, a.disposition, a.content_id, a.r2_key, a.created_at, unix_timestamp() FROM message_attachments a JOIN messages m ON m.id = a.message_id WHERE m.mailbox_id = OLD.id AND NOT m.private_draft AND m.status NOT IN ('draft', 'template');
	UPDATE mail_archive_mailboxes SET deleted_at = unix_timestamp() WHERE mailbox_id = OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER users_archivar_bd BEFORE DELETE ON users FOR EACH ROW
BEGIN
	INSERT INTO mail_archive (id, mailbox_id, user_id, domain_id, direction, provider_message_id, thread_id, from_addr, to_addr, cc_addr, bcc_addr, reply_to, subject, snippet, text_body, html_body, raw_r2_key, status, created_at, deleted_at)
	SELECT m.id, m.mailbox_id, m.user_id, m.domain_id, m.direction, m.provider_message_id, m.thread_id, m.from_addr, m.to_addr, m.cc_addr, m.bcc_addr, m.reply_to, m.subject, m.snippet, m.text_body, m.html_body, m.raw_r2_key, m.status, m.created_at, unix_timestamp() FROM messages m WHERE (m.user_id = OLD.id OR m.mailbox_id IN (SELECT b.id FROM mailboxes b WHERE b.user_id = OLD.id)) AND NOT m.private_draft AND m.status NOT IN ('draft', 'template')
	ON DUPLICATE KEY UPDATE mailbox_id = coalesce(values(mailbox_id), mail_archive.mailbox_id), status = values(status), deleted_at = values(deleted_at);
	INSERT IGNORE INTO mail_archive_attachments (id, message_id, filename, content_type, size, disposition, content_id, r2_key, created_at, deleted_at)
	SELECT a.id, a.message_id, a.filename, a.content_type, a.size, a.disposition, a.content_id, a.r2_key, a.created_at, unix_timestamp() FROM message_attachments a JOIN messages m ON m.id = a.message_id WHERE (m.user_id = OLD.id OR m.mailbox_id IN (SELECT b.id FROM mailboxes b WHERE b.user_id = OLD.id)) AND NOT m.private_draft AND m.status NOT IN ('draft', 'template');
	UPDATE mail_archive_mailboxes SET deleted_at = unix_timestamp() WHERE owner_user_id = OLD.id AND deleted_at IS NULL;
END;
--> statement-breakpoint
CREATE TRIGGER domains_archivar_bd BEFORE DELETE ON domains FOR EACH ROW
BEGIN
	INSERT INTO mail_archive (id, mailbox_id, user_id, domain_id, direction, provider_message_id, thread_id, from_addr, to_addr, cc_addr, bcc_addr, reply_to, subject, snippet, text_body, html_body, raw_r2_key, status, created_at, deleted_at)
	SELECT m.id, m.mailbox_id, m.user_id, m.domain_id, m.direction, m.provider_message_id, m.thread_id, m.from_addr, m.to_addr, m.cc_addr, m.bcc_addr, m.reply_to, m.subject, m.snippet, m.text_body, m.html_body, m.raw_r2_key, m.status, m.created_at, unix_timestamp() FROM messages m WHERE m.mailbox_id IN (SELECT b.id FROM mailboxes b WHERE b.domain_id = OLD.id) AND NOT m.private_draft AND m.status NOT IN ('draft', 'template')
	ON DUPLICATE KEY UPDATE mailbox_id = coalesce(values(mailbox_id), mail_archive.mailbox_id), status = values(status), deleted_at = values(deleted_at);
	INSERT IGNORE INTO mail_archive_attachments (id, message_id, filename, content_type, size, disposition, content_id, r2_key, created_at, deleted_at)
	SELECT a.id, a.message_id, a.filename, a.content_type, a.size, a.disposition, a.content_id, a.r2_key, a.created_at, unix_timestamp() FROM message_attachments a JOIN messages m ON m.id = a.message_id WHERE m.mailbox_id IN (SELECT b.id FROM mailboxes b WHERE b.domain_id = OLD.id) AND NOT m.private_draft AND m.status NOT IN ('draft', 'template');
	UPDATE mail_archive_mailboxes SET deleted_at = unix_timestamp() WHERE domain_id = OLD.id AND deleted_at IS NULL;
END;
--> statement-breakpoint
CREATE TRIGGER users_archivar_dueno AFTER UPDATE ON users FOR EACH ROW
BEGIN
	UPDATE mail_archive_mailboxes SET owner_name = NEW.name, owner_email = NEW.email WHERE owner_user_id = NEW.id;
END;

# Archivo de correos (estilo Google Vault)

Administración → **Archivo de correos** (`/archive`). El superadministrador dueño de la instalación (`users.is_primary_admin`) busca y lee todos los correos enviados y recibidos de todas las cuentas, aunque la persona los haya borrado, haya vaciado la papelera, o su buzón, su cuenta o su dominio ya no existan. Nadie más entra: ni otros admins, ni los admins de dominio, ni las claves de API.

## Qué guarda

- Todo correo recibido o enviado que se borre desde que se aplicó la migración, con sus adjuntos y el original (`.eml`). No caduca.
- El correo que sigue en los buzones no se duplica: el archivo muestra los dos juntos.

No guarda borradores ni plantillas (nunca se enviaron), correos rechazados o solo reenviados por una regla (no se guardan en ningún buzón), ni lo que se borró antes de aplicar la migración.

## Cómo funciona

- Triggers de la migración `mail_archive` (PostgreSQL 0049, SQLite 0124, MySQL 0048) copian la fila a `mail_archive` y `mail_archive_attachments` antes de cada borrado, venga de donde venga. `mail_archive_mailboxes` recuerda cada buzón que existió y su dueño. Ninguna tiene claves foráneas, para que nada las borre en cascada.
- `withMailArchive` (`src/lib/mail-archive/retention.ts`) envuelve `env.BUCKET`: `delete` conserva los archivos que pertenecen a un correo vivo o archivado. Un borrado nuevo queda cubierto sin hacer nada; no saltarse `env.BUCKET`.
- `discardUnsavedMessage` es lo único que borra del archivo: deshace un correo que no llegó a guardarse entero y que se va a reintentar.
- Cada búsqueda, lectura y descarga queda en `audit_logs` (`archive.search`, `archive.view`, `archive.download`).
- En la Data API de Supabase las tres tablas están cerradas (RLS sin políticas).

## Límites

- Los respaldos de la app no incluyen el archivo, y restaurar uno no lo cambia: si no, un respaldo viejo lo haría retroceder. Lo cubren los respaldos de la base de datos (Supabase) y del almacén de archivos.
- «Quitar datos» de la app Email vacía los buzones, pero el archivo queda.
- La base de datos y el almacén ya no se achican al borrar correo.
- No hay botón para borrar del archivo. Si alguien pide por ley que se eliminen sus datos, hay que hacerlo a mano en la base de datos y el almacén.

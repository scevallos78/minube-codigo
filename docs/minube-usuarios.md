# Cómo recibe su acceso una persona

1. El admin (superadmin o admin del dominio) entra en `/consola`, pulsa **Nuevo buzón** y escribe la dirección, el nombre y, si lo tiene, un correo personal de la persona.
2. Se crea la cuenta sin contraseña. Si hay correo personal, sale una invitación a esa dirección, nunca al buzón nuevo, que la persona aún no puede abrir. El admin ve además el mismo mensaje para copiarlo o mandarlo por WhatsApp.
3. La persona abre `/activar?token=…`, elige su contraseña y queda en su bandeja. Después entra en `/login` con su dirección completa; la página es la misma para todos los dominios.

- El enlace sirve una vez. Vence en 7 días si la persona nunca ha entrado y en 24 horas si ya había entrado.
- **Enviar acceso**, en la tabla de buzones, genera un enlace nuevo y anula los anteriores.
- Las cuentas con buzón en el dominio pero sin membresía (creadas fuera de la consola) también tienen el botón, solo para el superadmin.
- Un admin de dominio solo puede generar el enlace de cuentas creadas en su dominio que no estén en dominios que él no administre. Nadie puede generar el de un superadmin (`canIssueAccessLink`).
- El admin puede elegir **Con una contraseña que pongo yo**: no sale invitación y la contraseña se la pasa él.
- Necesita `APP_URL`. El correo sale de `SENDGRID_SYSTEM_EMAIL_FROM`.

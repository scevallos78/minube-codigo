# minube.biz en local

Todo corre en la máquina, sin cuentas reales ni gastos.

1. `supabase start` (Docker) en esta carpeta: Postgres, Auth, Storage, Realtime, pgmq y Edge Functions.
2. `.env.local` con `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
   `SUPABASE_JWT_SECRET` (de `supabase status -o env`), `CRON_SECRET`, `MULTIDOMINIO_DNS_SIMULADO=1` y `APP_URL=http://localhost:3000`
   (sin `APP_URL` no sale el correo de «Olvidé mi contraseña»).
3. SendGrid simulado: `node scripts/local/sendgrid-simulado.mjs` (puerto 4010) y en `.env.local`
   `SENDGRID_API_KEY=SG.simulado-local`, `SENDGRID_BASE_URL=http://127.0.0.1:4010`, `SENDGRID_SIMULADO=1`, y `REGISTRO_PUBLICO=1` para probar el alta en http://localhost:3000/registro (prueba: `node tests/multidominio/registro.e2e.mjs`).
   Los envíos quedan en `/tmp/sendgrid-simulado.jsonl`.
4. `scripts/local/dev.sh --reset` reinicia la base y arranca la app en http://localhost:3000.

Pruebas:

- `node tests/multidominio/rebanada.e2e.mjs`: agregar dominio → buzón → correo entrante → bandeja.
- `scripts/local/probar-aislamiento.sh`: aislamiento por dominio con RLS.
- `node scripts/local/simular-sendgrid.mjs --to ventas@cartelera.digital`: un correo entrante.
- `MAILFLARE_REALTIME=supabase` y `node scripts/local/probar-realtime.mjs <correo> <clave>`: aviso de correo
  nuevo por Supabase Realtime (el camino de Vercel). En el navegador se activa solo cuando hay
  `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`; prueba: `node tests/multidominio/en-vivo.e2e.mjs`.

Producción (web en minube.biz, sistema en app.minube.biz) necesita, aparte: claves reales de SendGrid (`SENDGRID_API_KEY`,
`SENDGRID_EVENT_PUBLIC_KEY`), proyecto Supabase, Vercel y DNS/MX de cada dominio.

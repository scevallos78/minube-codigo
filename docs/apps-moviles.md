# Apps de iOS y Android

Las apps viven en `mobile/` (Capacitor). Abren `https://app.minube.biz` dentro de una app propia, así que **un cambio en la web llega a los teléfonos sin publicar otra versión**. Solo hace falta publicar cuando cambia algo de `mobile/`.

| | |
|---|---|
| Identificador en las dos tiendas | `biz.minube.app` (no se puede cambiar después de publicar) |
| Nombre en las tiendas | minube.biz Workspace |
| Nombre bajo el ícono | minube.biz |
| Android | mínimo 8.0 (API 26), objetivo API 37 |
| Necesario para compilar | Node 24, Java 21 y Android SDK; para iOS, un Mac con Xcode 27 |

## Compilar

```bash
cd mobile
npm ci
npx cap sync
npx cap open android   # o ios
```

El flujo «Apps móviles» de GitHub Actions compila las dos en cada PR que toca `mobile/`, las abre en un emulador y guarda capturas. Falla si alguna se cierra o si Android no muestra la pantalla de entrada. El `.apk` que deja para descargar está firmado con una clave desechable: sirve para probar, no para la tienda.

## Avisos de correo nuevo

Sin estas claves la app funciona igual y no pide permiso de avisos.

| Teléfono | Dónde se saca | Dónde va |
|---|---|---|
| iPhone | Apple Developer → Keys → clave con «Apple Push Notifications service» | Vercel: `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` |
| Android | Firebase → proyecto con la app `biz.minube.app` → Cuentas de servicio | Vercel: `FCM_SERVICE_ACCOUNT` (el JSON completo) |
| Android | Firebase → la misma app → `google-services.json` | `mobile/android/app/google-services.json` antes de compilar |

El aviso solo dice que llegó un correo: nunca lleva remitente ni asunto.

## Publicar en Google Play

1. Crear la app en Play Console con el identificador `biz.minube.app` y aceptar Play App Signing.
2. Guardar la clave de subida en los secretos del repositorio, nunca en el código: `ANDROID_FIRMA`, en una sola línea con la forma `contraseña:almacén en base64` (almacén PKCS12 con el alias `subida`; la contraseña no puede llevar dos puntos). Si se pierde, el titular de la cuenta puede pedir a Google que la cambie.
3. Ejecutar en GitHub Actions «Versión de Android para Google Play» sobre `main`. Compila, firma y sube el número de versión solo. Con el secreto opcional `GOOGLE_SERVICES_JSON` incluye los avisos.
4. Descargar `app-release.aab` del resultado y subirlo a la prueba interna y, cuando esté bien, a producción. Una cuenta personal creada después del 13 de noviembre de 2023 necesita antes una prueba cerrada con al menos 12 personas durante 14 días; una cuenta de empresa no.

## Publicar en App Store

1. Tener activo el Apple Developer Program.
2. Registrar `biz.minube.app` con la capacidad Push Notifications y crear la app en App Store Connect.
3. En Xcode: elegir el equipo en Signing & Capabilities, subir el número de compilación, Product → Archive → Distribute App. Queda en TestFlight para probar.

## Lo que piden las dos tiendas

- Política de privacidad: `https://app.minube.biz/privacidad`.
- Una cuenta de prueba con correos de ejemplo para quien revisa la app.
- Capturas, imagen de portada e ícono (`mobile/tiendas/`; el ícono se genera con `mobile/scripts/generar-iconos.mjs`).
- Formulario de datos: correo, nombre, contenido de mensajes, archivos y contactos; se usan para dar el servicio, van cifrados en tránsito y no se comparten con fines publicitarios.
- Eliminar la cuenta: si `REGISTRO_PUBLICO=1`, las tiendas exigen poder pedirlo desde la app. Hoy el registro está cerrado y `/privacidad` explica cómo pedirlo.
- El repositorio público: la ficha y la pantalla Acerca de dicen que el código está publicado, y hoy es privado.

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

`https://apk.minube.biz/apk` (o `https://app.minube.biz/apk`) baja la app de prueba con avisos (`public/descargas/`, dirección en `next.config.ts`). Cualquiera con la dirección puede bajarla. Está firmada con una clave desechable: hay que desinstalarla antes de instalar la de Google Play. Quitarla cuando la app esté publicada.

## Avisos de correo nuevo

Sin estas claves la app funciona igual y no pide permiso de avisos.

| Teléfono | Dónde se saca | Dónde va |
|---|---|---|
| iPhone | Apple Developer → Keys → clave con «Apple Push Notifications service» | Vercel: `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` |
| Android | Firebase → proyecto con la app `biz.minube.app` → Cuentas de servicio | Vercel: `FCM_SERVICE_ACCOUNT` (el JSON completo) |
| Android | Firebase → la misma app → `google-services.json` | GitHub: secreto `GOOGLE_SERVICES_JSON` (el JSON completo) |

La versión 1.0.0 de Android se compiló sin Firebase, y registrar el teléfono la cerraría. Por eso `mobile/scripts/activar-avisos-android.mjs` pone Firebase y agrega `MinubeAvisos/1` a la marca del navegador: la web solo registra un Android con esa marca y a los demás les pide actualizar. Para compilar en local con avisos: `GOOGLE_SERVICES_JSON="$(cat google-services.json)" node scripts/activar-avisos-android.mjs` antes de `npx cap sync`, sin guardar en git el cambio de `capacitor.config.json`.

El aviso solo dice que llegó un correo: nunca lleva remitente ni asunto. Los recordatorios del calendario usan el mismo registro y el canal de Android `calendario`; solo dicen cuándo es el evento, nunca su nombre ni el lugar, y al tocarlos se abre `/calendar`.

## Publicar en Google Play

1. Crear la app en Play Console con el identificador `biz.minube.app` y aceptar Play App Signing.
2. Guardar la clave de subida en los secretos del repositorio, nunca en el código: `ANDROID_FIRMA`, en una sola línea con la forma `contraseña:almacén en base64` (almacén PKCS12 con el alias `subida`; la contraseña no puede llevar dos puntos). Si se pierde, el titular de la cuenta puede pedir a Google que la cambie.
3. Ejecutar en GitHub Actions «Versión de Android para Google Play» sobre `main`. Compila, firma y sube el número de versión solo. Necesita también el secreto `GOOGLE_SERVICES_JSON`: sin él se detiene, salvo que se desmarque «Incluir los avisos». No publicar una versión sin avisos después de una que los tenga.
4. El mismo proceso lo sube solo a la prueba interna, con las novedades de `mobile/tiendas/novedades.txt`. Cuando esté bien, pasarlo a producción en Play Console. Una cuenta personal creada después del 13 de noviembre de 2023 necesita antes una prueba cerrada con al menos 12 personas durante 14 días; una cuenta de empresa no.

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

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(tmpdir(), "minube-native-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

async function bundle(entry, outfile) {
	await build({
		entryPoints: [join(root, entry)],
		outfile: join(outDir, outfile),
		bundle: true,
		platform: "node",
		format: "esm",
		target: "node22",
		logLevel: "silent",
		alias: { "@": join(root, "src") },
	});
	return import(pathToFileURL(join(outDir, outfile)).href);
}

const fcm = await bundle("src/lib/push/fcm.ts", "fcm.mjs");
const { readPushTarget } = await bundle("src/lib/native/push-utils.ts", "push-utils.mjs");
const { safeFileName } = await bundle("src/lib/native/files.ts", "files.mjs");
const { isNativeUserAgent, canRegisterAppPush } = await bundle("src/lib/native/platform.ts", "platform.mjs");
const APP_ID = readFileSync(join(root, "src/lib/push/app-push.ts"), "utf8").match(/APP_ID = "([^"]+)"/)[1];

const message = { type: "new_message", messageId: "msg_1", mailboxId: "mbx_1", from: "ana@ejemplo.com", fromName: "Ana Pérez", subject: "Factura secreta" };

test("la cuenta de servicio de Firebase se lee completa o no se usa", () => {
	const account = { project_id: "minube", client_email: "push@minube.iam.gserviceaccount.com", private_key: "PEM" };
	assert.deepEqual(fcm.fcmConfig({ FCM_SERVICE_ACCOUNT: JSON.stringify(account) }), { projectId: "minube", clientEmail: account.client_email, privateKey: "PEM" });
	assert.equal(fcm.fcmConfig({}), null);
	assert.equal(fcm.fcmConfig({ FCM_SERVICE_ACCOUNT: "{mal" }), null);
	assert.equal(fcm.fcmConfig({ FCM_SERVICE_ACCOUNT: JSON.stringify({ project_id: "minube" }) }), null);
});

test("el JWT para Google lleva una firma RS256 válida", async () => {
	const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
	const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
	const privateKey = `-----BEGIN PRIVATE KEY-----\n${pkcs8.replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----\n`;
	const jwt = await fcm.signFcmAssertion({ projectId: "minube", clientEmail: "push@minube", privateKey }, 1000);
	const [header, claims, signature] = jwt.split(".");
	assert.deepEqual(JSON.parse(Buffer.from(claims, "base64url")), { iss: "push@minube", scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: 1000, exp: 4600 });
	assert.equal(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", pair.publicKey, Buffer.from(signature, "base64url"), Buffer.from(`${header}.${claims}`)), true);
});

test("el aviso de Android no revela remitente ni asunto, y abre el mensaje", () => {
	const body = fcm.buildFcmMessage("tok", "usr_1", message, { title: "minube.biz", body: "Tienes un correo nuevo" });
	assert.doesNotMatch(JSON.stringify(body), /Ana|ejemplo|Factura/);
	assert.deepEqual(readPushTarget(body.message.data), { messageId: "msg_1", accountId: "usr_1" });
});

test("un recordatorio del calendario va al canal «calendario» y abre el calendario, sin el título del evento", () => {
	const content = { title: "Recordatorio de tu calendario", body: "Tienes un evento hoy a las 15:00", tag: "calendar:evt_1:1", url: "/calendar", channel: "calendario" };
	const { message } = fcm.buildFcmContent("tok", "usr_1", content);
	assert.deepEqual(message.notification, { title: content.title, body: content.body });
	assert.deepEqual(message.android.notification, { channel_id: "calendario", tag: "calendar:evt_1:1" });
	assert.deepEqual(readPushTarget(message.data), { url: "/calendar", accountId: "usr_1" });
	assert.deepEqual(readPushTarget({ mf: { v: 1, accountId: "usr_1", url: "/calendar" } }), { url: "/calendar", accountId: "usr_1" });
});

test("el toque de un aviso no abre direcciones desconocidas", () => {
	for (const url of ["https://malo.example", "//malo.example", "/calendar/../users", "/users", "javascript:alert(1)", 7]) {
		assert.equal(readPushTarget({ accountId: "usr_1", url }), null, String(url));
	}
});

test("el destino de un aviso se lee en los dos formatos y rechaza rutas", () => {
	assert.deepEqual(readPushTarget({ aps: {}, mf: { v: 1, accountId: "usr_1", messageId: "msg_1" } }), { messageId: "msg_1", accountId: "usr_1" });
	assert.equal(readPushTarget({ messageId: "../admin" }), null);
	assert.equal(readPushTarget(null), null);
});

test("los nombres de archivo no salen de la caché de la app", () => {
	assert.equal(safeFileName("../../etc/passwd"), "_.._etc_passwd");
	assert.equal(safeFileName("Factura año 2026.pdf"), "Factura año 2026.pdf");
	assert.equal(safeFileName("..."), "archivo");
});

test("el identificador de la app es el mismo en la web, Android e iOS", () => {
	const config = JSON.parse(readFileSync(join(root, "mobile/capacitor.config.json"), "utf8"));
	assert.equal(config.appId, APP_ID);
	assert.match(readFileSync(join(root, "mobile/android/app/build.gradle"), "utf8"), new RegExp(`applicationId "${APP_ID}"`));
	assert.match(readFileSync(join(root, "mobile/ios/App/App.xcodeproj/project.pbxproj"), "utf8"), new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = ${APP_ID};`));
});

test("el servidor reconoce la app por la marca que agrega Capacitor", () => {
	const { appendUserAgent } = JSON.parse(readFileSync(join(root, "mobile/capacitor.config.json"), "utf8"));
	assert.equal(isNativeUserAgent(`Mozilla/5.0 (Linux; Android 17) ${appendUserAgent}`), true);
	assert.equal(isNativeUserAgent("Mozilla/5.0 (Linux; Android 17)"), false);
	assert.equal(isNativeUserAgent(null), false);
});

test("abrir un correo desde un aviso tiene su propia página", () => {
	// Los avisos del teléfono y del navegador cargan /inbox/<id> desde cero, sin pasar por la lista.
	assert.match(readFileSync(join(root, "src/app/(dashboard)/inbox/[messageId]/page.tsx"), "utf8"), /page="inbox\/\[messageId\]"/);
	assert.match(readFileSync(join(root, "packages/plugin-app-email/src/pages.tsx"), "utf8"), /"inbox\/\[messageId\]":/);
});

/** `push.ts` con el teléfono y el servidor simulados: devuelve lo que la app le pidió al teléfono. */
async function openApp({ platform, userAgent, server }) {
	const calls = [];
	const outfile = join(outDir, `push-${platform}-${Math.random().toString(36).slice(2)}.mjs`);
	globalThis.pushTest = {
		platform,
		PushNotifications: new Proxy({}, { get: (_, name) => async (argument) => {
			calls.push(name === "createChannel" ? `createChannel:${argument.id}` : name);
			return { receive: "granted" };
		} }),
		authFetch: async () => Response.json(server),
	};
	globalThis.window = { Capacitor: { isNativePlatform: () => true, getPlatform: () => platform }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
	Object.defineProperty(globalThis, "navigator", { value: { userAgent }, configurable: true });
	await build({
		entryPoints: [join(root, "src/lib/native/push.ts")], outfile, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent",
		plugins: [{ name: "telefono", setup(builder) {
			builder.onResolve({ filter: /^(@\/lib\/auth\/client|\.\/plugins)$/ }, ({ path }) => ({ path, namespace: "telefono" }));
			builder.onLoad({ filter: /.*/, namespace: "telefono" }, () => ({ contents: 'export const { PushNotifications, authFetch } = globalThis.pushTest; export const getClientSessionToken = () => "sesion";' }));
		} }],
	});
	const push = await import(pathToFileURL(outfile).href);
	await push.syncAppPush({ mail: "Correo nuevo", calendar: "Recordatorio" });
	const requested = [...calls];
	return { calls: requested, state: await push.getAppPushState() };
}

const OLD_ANDROID = "Mozilla/5.0 (Linux; Android 17) MinubeApp/1";

test("una app de Android sin Firebase nunca se registra: registrarla la cierra", async () => {
	const { calls, state } = await openApp({ platform: "android", userAgent: OLD_ANDROID, server: { android: true, ios: false } });
	assert.deepEqual(calls, []);
	assert.deepEqual([state.available, state.needsUpdate, state.enabled], [false, true, false]);
	const off = await openApp({ platform: "android", userAgent: OLD_ANDROID, server: { android: false, ios: false } });
	assert.equal(off.state.needsUpdate, false, "sin claves en el servidor, actualizar no serviría");
});

test("una app de Android con Firebase crea los dos canales y se registra", async () => {
	const { calls, state } = await openApp({ platform: "android", userAgent: `${OLD_ANDROID} MinubeAvisos/1`, server: { android: true, ios: false } });
	assert.deepEqual(calls.filter((name) => name !== "addListener"), ["checkPermissions", "createChannel:correo", "createChannel:calendario", "register"]);
	assert.deepEqual([state.available, state.needsUpdate, state.enabled], [true, false, true]);
	assert.equal(canRegisterAppPush("ios", "MinubeApp/1"), true);
});

test("activar los avisos exige el archivo de Firebase de esta app y deja la marca una sola vez", () => {
	const mobile = join(outDir, "mobile");
	mkdirSync(join(mobile, "android/app"), { recursive: true });
	cpSync(join(root, "mobile/scripts/activar-avisos-android.mjs"), join(mobile, "scripts/activar-avisos-android.mjs"));
	cpSync(join(root, "mobile/capacitor.config.json"), join(mobile, "capacitor.config.json"));
	const run = (json) => spawnSync(process.execPath, [join(mobile, "scripts/activar-avisos-android.mjs")], { env: { ...process.env, GOOGLE_SERVICES_JSON: json } }).status;
	const services = (name) => JSON.stringify({ client: [{ client_info: { android_client_info: { package_name: name } } }] });
	for (const bad of ["", "{mal", services("otra.app")]) assert.equal(run(bad), 1, bad);
	assert.equal(existsSync(join(mobile, "android/app/google-services.json")), false);
	assert.equal(run(services(APP_ID)), 0);
	assert.equal(run(services(APP_ID)), 0);
	const { appendUserAgent } = JSON.parse(readFileSync(join(mobile, "capacitor.config.json"), "utf8"));
	assert.equal(appendUserAgent, "MinubeApp/1 MinubeAvisos/1");
	assert.equal(canRegisterAppPush("android", appendUserAgent), true);
});

test("Firebase no crea el identificador del teléfono hasta que la persona acepta los avisos, y no hay estadísticas", () => {
	// Google Play tiene declarado el identificador como opcional y la app sin estadísticas.
	assert.match(readFileSync(join(root, "mobile/android/app/src/main/AndroidManifest.xml"), "utf8"), /firebase_messaging_auto_init_enabled"\s+android:value="false"/);
	for (const file of ["mobile/package.json", "mobile/android/app/build.gradle", "mobile/android/build.gradle"]) assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /analytics|crashlytics/i);
});

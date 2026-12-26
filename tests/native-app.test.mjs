import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
const { isNativeUserAgent } = await bundle("src/lib/native/platform.ts", "platform.mjs");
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

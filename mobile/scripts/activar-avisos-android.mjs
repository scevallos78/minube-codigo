// Pone Firebase en la app de Android y la marca que le dice a la web que puede registrar el teléfono.
// Uso, desde mobile/ y antes de `cap sync`: GOOGLE_SERVICES_JSON='{…}' node scripts/activar-avisos-android.mjs
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const configFile = new URL("capacitor.config.json", root);
const MARK = "MinubeAvisos/1";

function fail(message) {
	console.error(`::error::${message}`);
	process.exit(1);
}

const raw = process.env.GOOGLE_SERVICES_JSON?.trim();
if (!raw) fail("Falta el secreto GOOGLE_SERVICES_JSON (el contenido de google-services.json de Firebase)");
let services;
try {
	services = JSON.parse(raw);
} catch {
	fail("GOOGLE_SERVICES_JSON no es un JSON válido: pega el archivo completo");
}
const config = JSON.parse(readFileSync(configFile, "utf8"));
const packages = (services.client ?? []).map((client) => client.client_info?.android_client_info?.package_name);
if (!packages.includes(config.appId)) fail(`GOOGLE_SERVICES_JSON no es de la app ${config.appId}`);

writeFileSync(new URL("android/app/google-services.json", root), raw);
if (!config.appendUserAgent.includes(MARK)) config.appendUserAgent += ` ${MARK}`;
writeFileSync(configFile, `${JSON.stringify(config, null, "\t")}\n`);
console.log("Avisos de Android activados");

/*
 * Archivo de correos (docs/archivo-de-correos.md): nada de lo que borra correo puede quitarlo del archivo.
 * Corre las migraciones reales en PGlite (el dialecto de producción) y en SQLite.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-mail-archive-"));
after(() => rmSync(outDir, { recursive: true, force: true }));
await build({
	entryPoints: { run: join(root, "tests/fixtures/mail-archive.ts") },
	outdir: outDir,
	outExtension: { ".js": ".mjs" },
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	alias: { "@": join(root, "src") },
	packages: "external",
	logLevel: "silent",
	loader: { ".md": "text" },
});

for (const [dialect, url] of [["postgres", "pglite://memory"], ["sqlite", `file:${join(outDir, "archive.db")}`]]) {
	test(`el archivo sobrevive a todo borrado (${dialect})`, () => {
		const result = spawnSync(process.execPath, [join(outDir, "run.mjs"), url], { env: { ...process.env, DATABASE_URL: url, MAILFLARE_DB_DIALECT: dialect }, encoding: "utf8", timeout: 120_000 });
		assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
	});
}

import assert from "node:assert/strict";
import test from "node:test";
import { bundle } from "./helpers/plugin-bundle.mjs";

// minube.biz quitó storage-r2 (Cloudflare); queda la prueba de app-calls.
const { videoCalls } = await bundle("small", `
	export { default as videoCalls } from "./packages/plugin-app-calls/src/index.ts";
`);

test("calls shows one setup line and reports ok", async () => {
	assert.equal(videoCalls.id, "app-calls");
	const [check] = videoCalls.registers["setup.checks"];
	const result = await check.run({ env: {} });
	assert.equal(result.status, "ok");
	assert.match(result.message, /video provider/i);
});

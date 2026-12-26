import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

// B-06: the fork must never be replaced by Mailflare's tree.
test("minube.biz: self-update has no default source repository (B-06)", () => {
	const workflow = read(".github/workflows/deploy-update.yml");
	assert.doesNotMatch(workflow, /coworkinc\/mailflare/);
	assert.match(workflow, /UPDATE_SOURCE_REPOSITORY: \$\{\{ vars\.UPDATE_SOURCE_REPOSITORY \}\}/);
	assert.match(workflow, /if \[ -z "\$\{UPDATE_SOURCE_REPOSITORY\}" \]; then[\s\S]*?exit 1/);

	const utils = read("src/app/api/admin/update/utils.ts");
	assert.doesNotMatch(utils, /coworkinc\/mailflare/);
	assert.match(utils, /name: "UPDATE_SOURCE_REPOSITORY"/);
});

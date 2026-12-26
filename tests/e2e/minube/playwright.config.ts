import { defineConfig, devices } from "@playwright/test";

/**
 * Suite de minube.biz (F06). Corre contra el entorno local ya levantado (docs/minube-local.md):
 *   npx playwright test -c tests/e2e/minube --trace off
 * CHROME_PATH apunta a un Chromium ya instalado si la versión de Playwright no trae el suyo.
 */
export default defineConfig({
	testDir: ".",
	fullyParallel: false,
	workers: 1,
	retries: 0,
	timeout: 60_000,
	reporter: [["list"], ["json", { outputFile: "/tmp/minube-e2e.json" }]],
	use: {
		baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
		trace: "off",
		launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
	},
	projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

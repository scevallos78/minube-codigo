// Genera los íconos y pantallas de inicio de las dos apps desde el símbolo de la marca (public/brand/simbolo.svg).
// Uso: npm run assets (usa el Playwright del repositorio; CHROMIUM_PATH indica otro Chromium).
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const mobile = join(dirname(fileURLToPath(import.meta.url)), "..");
const res = join(mobile, "android/app/src/main/res");
const assets = join(mobile, "ios/App/App/Assets.xcassets");

const GREEN = "#0f6b62";
const PAPER = "#f6f8fc";
const cloud = `<circle cx="262" cy="222" r="92" fill="#e9a27c"/><circle cx="168" cy="276" r="70" fill="#fff" stroke="${GREEN}" stroke-width="10"/><circle cx="350" cy="266" r="80" fill="#fff" stroke="${GREEN}" stroke-width="10"/><rect x="104" y="280" width="320" height="76" rx="38" fill="#fff"/>`;
// El centro de la nube es (264, 243): `scale` la mide respecto al lienzo de 512.
const art = (scale) => `<g transform="translate(256 256) scale(${scale}) translate(-264 -243)">${cloud}</g>`;
const silhouette = `<g transform="translate(256 256) scale(1.35) translate(-264 -243)" fill="#fff"><circle cx="262" cy="222" r="92"/><circle cx="168" cy="286" r="70"/><circle cx="350" cy="276" r="80"/><rect x="104" y="280" width="320" height="76" rx="38"/></g>`;
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${body}</svg>`;
const tile = (radius) => svg(`<rect width="512" height="512" rx="${radius}" fill="${GREEN}"/>${art(1)}`);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const page = await browser.newPage();
async function render(file, width, height, markup, { background = "transparent", size = Math.min(width, height) } = {}) {
	await page.setViewportSize({ width, height });
	await page.setContent(`<style>*{margin:0}body{width:${width}px;height:${height}px;background:${background};display:grid;place-items:center}svg{width:${size}px;height:${size}px;display:block}</style>${markup}`);
	await page.screenshot({ path: file, omitBackground: background === "transparent" });
}

// iOS no admite transparencia en el ícono y redondea las esquinas por su cuenta.
await render(join(assets, "AppIcon.appiconset/AppIcon-512@2x.png"), 1024, 1024, svg(art(1.1)), { background: GREEN });
for (const suffix of ["", "-1", "-2"]) await render(join(assets, `Splash.imageset/splash-2732x2732${suffix}.png`), 2732, 2732, tile(112), { background: PAPER, size: 420 });

for (const [density, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
	await render(join(res, `mipmap-${density}/ic_launcher.png`), 48 * scale, 48 * scale, tile(96));
	await render(join(res, `mipmap-${density}/ic_launcher_round.png`), 48 * scale, 48 * scale, tile(256));
	// Ícono adaptable: Android recorta, solo el 61 % central se ve siempre.
	await render(join(res, `mipmap-${density}/ic_launcher_foreground.png`), 108 * scale, 108 * scale, svg(art(0.72)));
	mkdirSync(join(res, `drawable-${density}`), { recursive: true });
	await render(join(res, `drawable-${density}/ic_aviso.png`), 24 * scale, 24 * scale, svg(silhouette));
}
await render(join(mobile, "tiendas/icono-play-512.png"), 512, 512, svg(art(1.1)), { background: GREEN });
await browser.close();

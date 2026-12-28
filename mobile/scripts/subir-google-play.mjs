// Sube un paquete .aab ya firmado a la prueba interna de Google Play. Nunca toca la pista de producción.
// Uso: PLAY_TOKEN=… node subir-google-play.mjs <identificador de la app> <archivo.aab> <archivo de novedades>
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

const API = "https://androidpublisher.googleapis.com";
const PISTA = "internal";
const LIMITE_NOVEDADES = 500;

export async function subir({ app, nombre, paquete, novedades, token, pedir = fetch }) {
  const llamar = async (metodo, ruta, cuerpo, tipo = "application/json") => {
    const r = await pedir(`${API}${ruta}`, {
      method: metodo,
      headers: { authorization: `Bearer ${token}`, ...(cuerpo ? { "content-type": tipo } : {}) },
      body: cuerpo && tipo === "application/json" ? JSON.stringify(cuerpo) : cuerpo,
    });
    const texto = await r.text();
    if (!r.ok) throw new Error(`${metodo} ${ruta.split("?")[0]}: ${r.status} ${texto.slice(0, 600)}`);
    return texto ? JSON.parse(texto) : {};
  };

  const base = `/androidpublisher/v3/applications/${app}/edits`;
  const { id } = await llamar("POST", base, {});
  const { defaultLanguage } = await llamar("GET", `${base}/${id}/details`);
  const { versionCode } = await llamar(
    "POST",
    `/upload${base}/${id}/bundles?uploadType=media`,
    paquete,
    "application/octet-stream",
  );

  const publicar = async (status) => {
    await llamar("PUT", `${base}/${id}/tracks/${PISTA}`, {
      track: PISTA,
      releases: [
        {
          name: nombre,
          versionCodes: [String(versionCode)],
          status,
          releaseNotes: [{ language: defaultLanguage, text: novedades.trim().slice(0, LIMITE_NOVEDADES) }],
        },
      ],
    });
    await llamar("POST", `${base}/${id}:commit`);
    return { versionCode, status };
  };

  try {
    return await publicar("completed");
  } catch (e) {
    // Mientras la app no se haya publicado nunca, Google solo acepta versiones en borrador.
    if (!/status draft/i.test(e.message)) throw e;
    return publicar("draft");
  }
}

async function main() {
  const [app, archivo, notas] = process.argv.slice(2);
  const token = process.env.PLAY_TOKEN;
  if (!app || !archivo || !notas || !token) throw new Error("Faltan datos: app, archivo .aab, novedades o PLAY_TOKEN");
  const r = await subir({
    app,
    token,
    nombre: basename(archivo, ".aab"),
    paquete: await readFile(archivo),
    novedades: await readFile(notas, "utf8"),
  });
  console.log(
    r.status === "draft"
      ? `Versión ${r.versionCode} subida como BORRADOR a la prueba interna: falta lanzarla en Play Console.`
      : `Versión ${r.versionCode} disponible en la prueba interna.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}

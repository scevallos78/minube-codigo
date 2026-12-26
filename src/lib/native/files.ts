"use client";

function toBase64(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(reader.error);
		reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
		reader.readAsDataURL(blob);
	});
}

/** Un nombre de archivo seguro para la caché de la app. */
export function safeFileName(name: string): string {
	const clean = [...name].map((char) => ('/\\:*?"<>|'.includes(char) || char < " " ? "_" : char)).join("").replace(/^\.+/, "").trim();
	return clean.slice(-120) || "archivo";
}

/** Abre la hoja del teléfono (Guardar en Archivos, compartir, abrir con…) para un archivo de la app. */
export async function shareFile(pending: Promise<Response>, name: string): Promise<void> {
	const response = await pending;
	if (!response.ok) throw new Error(`La descarga respondió ${response.status}`);
	const data = await toBase64(await response.blob());
	const { Filesystem, Share } = await import("./plugins");
	const { uri } = await Filesystem.writeFile({ path: `descargas/${safeFileName(name)}`, data, directory: "CACHE", recursive: true });
	await Share.share({ files: [uri] });
}

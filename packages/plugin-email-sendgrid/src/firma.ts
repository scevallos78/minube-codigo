// Verificación de la firma de SendGrid (Inbound Parse y Event Webhook): ECDSA P-256 con SHA-256
// sobre (timestamp + cuerpo crudo). La firma llega en base64 (DER) y la clave pública en base64
// (SubjectPublicKeyInfo DER), tal como la muestra SendGrid.
const VENTANA_SEGUNDOS = 5 * 60;

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
	const clean = value.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
	const binary = atob(clean);
	return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** DER (SEQUENCE { INTEGER r, INTEGER s }) a r||s de 64 bytes, que es lo que pide WebCrypto. */
export function derToRaw(der: Uint8Array): Uint8Array<ArrayBuffer> | null {
	if (der[0] !== 0x30) return null;
	let offset = 2;
	if (der[1] & 0x80) offset = 2 + (der[1] & 0x7f);
	const parts: Uint8Array[] = [];
	for (let i = 0; i < 2; i++) {
		if (der[offset] !== 0x02) return null;
		const length = der[offset + 1];
		let value = der.slice(offset + 2, offset + 2 + length);
		offset += 2 + length;
		while (value.length > 32 && value[0] === 0) value = value.slice(1);
		if (value.length > 32) return null;
		const padded = new Uint8Array(32);
		padded.set(value, 32 - value.length);
		parts.push(padded);
	}
	const raw = new Uint8Array(64);
	raw.set(parts[0], 0);
	raw.set(parts[1], 32);
	return raw;
}

export async function verificarFirma(input: {
	publicKey: string;
	signature: string | null;
	timestamp: string | null;
	body: Uint8Array;
	ahora?: number;
}): Promise<boolean> {
	if (!input.signature || !input.timestamp) return false;
	const ts = Number(input.timestamp);
	const ahora = input.ahora ?? Math.floor(Date.now() / 1000);
	if (!Number.isFinite(ts) || Math.abs(ahora - ts) > VENTANA_SEGUNDOS) return false;
	try {
		const key = await crypto.subtle.importKey("spki", base64ToBytes(input.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
		const raw = derToRaw(base64ToBytes(input.signature));
		if (!raw) return false;
		const prefix = new TextEncoder().encode(input.timestamp);
		const data = new Uint8Array(prefix.length + input.body.length);
		data.set(prefix, 0);
		data.set(input.body, prefix.length);
		return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, raw, data);
	} catch {
		return false;
	}
}

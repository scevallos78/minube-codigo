/**
 * Lector mínimo de multipart/form-data que conserva los bytes de cada campo. SendGrid manda el
 * MIME completo en el campo `email`, que puede traer bytes de 8 bits que no son UTF-8: pasarlo
 * por FormData los estropearía.
 */
export type MultipartField = { name: string; filename?: string; contentType?: string; data: Uint8Array };

export function boundaryFrom(contentType: string): string | null {
	const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
	return (match?.[1] ?? match?.[2])?.trim() ?? null;
}

function indexOf(haystack: Uint8Array, needle: Uint8Array, from: number): number {
	outer: for (let i = from; i <= haystack.length - needle.length; i++) {
		for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
		return i;
	}
	return -1;
}

/** El boundary sale de la primera línea del cuerpo («--<boundary>»), por si no se guardó la cabecera. */
export function boundaryFromBody(body: Uint8Array): string | null {
	const head = new TextDecoder().decode(body.subarray(0, 300));
	const match = /^--([^\r\n]+)\r?\n/.exec(head);
	return match?.[1]?.trim() ?? null;
}

export function parseMultipart(body: Uint8Array, contentType: string): MultipartField[] {
	const boundary = boundaryFrom(contentType) ?? boundaryFromBody(body);
	if (!boundary) throw new Error("multipart sin boundary");
	const encoder = new TextEncoder();
	const delimiter = encoder.encode(`--${boundary}`);
	const fields: MultipartField[] = [];
	let position = indexOf(body, delimiter, 0);
	while (position !== -1) {
		let start = position + delimiter.length;
		if (body[start] === 0x2d && body[start + 1] === 0x2d) break; // --boundary-- final
		if (body[start] === 0x0d && body[start + 1] === 0x0a) start += 2;
		const next = indexOf(body, delimiter, start);
		if (next === -1) break;
		let end = next;
		if (body[end - 2] === 0x0d && body[end - 1] === 0x0a) end -= 2;
		const part = body.subarray(start, end);
		const headerEnd = indexOf(part, encoder.encode("\r\n\r\n"), 0);
		if (headerEnd !== -1) {
			const headerText = new TextDecoder().decode(part.subarray(0, headerEnd));
			const disposition = /content-disposition:([^\r\n]*)/i.exec(headerText)?.[1] ?? "";
			const name = /\bname="([^"]*)"/i.exec(disposition)?.[1];
			if (name !== undefined) {
				fields.push({
					name,
					filename: /\bfilename="([^"]*)"/i.exec(disposition)?.[1],
					contentType: /content-type:\s*([^\r\n]*)/i.exec(headerText)?.[1]?.trim(),
					data: part.subarray(headerEnd + 4),
				});
			}
		}
		position = next;
	}
	return fields;
}

export function fieldText(fields: MultipartField[], name: string): string | null {
	const field = fields.find((item) => item.name === name);
	return field ? new TextDecoder().decode(field.data) : null;
}

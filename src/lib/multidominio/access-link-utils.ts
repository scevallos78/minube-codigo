import { escapeHtml } from "@/lib/auth/password-reset-utils";

/** Días que sirve la invitación de una cuenta que nunca ha entrado. */
export const INVITE_DAYS = 7;
/** Horas que sirve el enlace para una cuenta que ya ha entrado antes. */
export const RESET_HOURS = 24;

export type AccessMessageInput = {
	name: string;
	email: string;
	link: string;
	loginUrl: string;
	appName: string;
	/** La persona nunca ha entrado. */
	firstTime: boolean;
};

function validity(firstTime: boolean): string {
	return firstTime ? `${INVITE_DAYS} días` : `${RESET_HOURS} horas`;
}

/** Texto plano: lo que recibe la persona por correo y lo que el admin copia o manda por WhatsApp. */
export function buildAccessMessage(input: AccessMessageInput): string {
	return [
		`Hola, ${input.name}:`,
		"",
		input.firstTime ? `Ya tienes tu correo ${input.email}.` : `Este es un enlace nuevo para entrar a tu correo ${input.email}.`,
		"",
		"1. Abre este enlace y elige tu contraseña:",
		input.link,
		"",
		`2. Desde entonces entra siempre en ${input.loginUrl} con ${input.email} y esa contraseña.`,
		"",
		`El enlace es solo para ti, sirve una vez y vence en ${validity(input.firstTime)}.`,
	].join("\n");
}

/** Cuando el admin puso la contraseña: no la repetimos, para que no viaje junto con la dirección. */
export function buildPasswordMessage(input: { name: string; email: string; loginUrl: string }): string {
	return [
		`Hola, ${input.name}:`,
		"",
		`Ya tienes tu correo ${input.email}.`,
		`Entra en ${input.loginUrl} con esa dirección. La contraseña te la paso aparte.`,
	].join("\n");
}

export function buildAccessEmail(input: AccessMessageInput): { subject: string; text: string; html: string } {
	const email = escapeHtml(input.email);
	const link = escapeHtml(input.link);
	const loginUrl = escapeHtml(input.loginUrl);
	const button = input.firstTime ? "Activar mi correo" : "Elegir contraseña";
	return {
		subject: input.firstTime ? `Tu correo ${input.email} está listo` : `Enlace para entrar a ${input.email}`,
		text: `${buildAccessMessage(input)}\n\nSi no esperabas este mensaje, ignóralo.\n${input.appName}`,
		html: [
			`<div style="max-width:520px;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1f2937">`,
			`<p>Hola, ${escapeHtml(input.name)}:</p>`,
			input.firstTime ? `<p>Ya tienes tu correo <b>${email}</b>. Solo falta que elijas tu contraseña.</p>` : `<p>Este es un enlace nuevo para entrar a tu correo <b>${email}</b>.</p>`,
			`<p style="margin:24px 0"><a href="${link}" style="display:inline-block;padding:12px 24px;border-radius:24px;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:bold">${button}</a></p>`,
			`<p>Desde entonces entra siempre en <a href="${loginUrl}">${loginUrl}</a> con <b>${email}</b> y esa contraseña.</p>`,
			`<p style="font-size:13px;color:#4b5563">El enlace es solo para ti, sirve una vez y vence en ${validity(input.firstTime)}. Si el botón no abre, copia esta dirección en tu navegador:<br><span style="word-break:break-all">${link}</span></p>`,
			`<p style="font-size:13px;color:#4b5563">Si no esperabas este mensaje, ignóralo.<br>${escapeHtml(input.appName)}</p>`,
			"</div>",
		].join(""),
	};
}

/** «ana@gmail.com» → «a•••@gmail.com»: el admin confirma a dónde salió sin ver la dirección entera. */
export function maskEmail(email: string): string {
	const at = email.lastIndexOf("@");
	return at < 1 ? "•••" : `${email[0]}•••${email.slice(at)}`;
}

export type AccessTarget = { role: string; homeDomainId: string | null; /** Dominios donde es miembro o tiene buzón. */ domainIds: string[] };

/**
 * Quién puede generar el enlace de otra cuenta. El enlace permite elegir la contraseña, o sea, entrar
 * como esa persona: el admin de un dominio solo puede con cuentas que nacieron en su dominio y que no
 * están en ningún dominio que él no administre (si no, saltaría el aislamiento). Nunca a un superadmin.
 */
export function canIssueAccessLink(actor: { superadmin: boolean; adminOf: string[] }, domainId: string, target: AccessTarget): boolean {
	if (target.role === "admin" || !target.domainIds.includes(domainId)) return false;
	if (actor.superadmin) return true;
	return target.homeDomainId === domainId && target.domainIds.every((id) => actor.adminOf.includes(id));
}

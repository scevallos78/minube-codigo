import { NextResponse } from "next/server";
import { z } from "zod";
import { getEnv } from "@/lib/cloudflare";
import { readJsonBody } from "@/lib/http/request";
import { RequestBodyTooLargeError } from "@/lib/http/errors";
import { isForeignBrowserRequest } from "@/lib/auth/origin";
import { allowSignupAttempt } from "@/lib/auth/rate-limit";
import { verifyTurnstileToken } from "@/lib/auth/turnstile";
import { completeLogin } from "@/lib/auth/login-response";
import { isRegistroAbierto, registrarEmpresa, RegistroError } from "@/lib/multidominio/registro";

const registroSchema = z.object({
	domain: z.string().min(1).max(253),
	localPart: z.string().min(1).max(64),
	name: z.string().max(120).default(""),
	company: z.string().max(120).optional(),
	password: z.string().min(1).max(128),
	plan: z.string().max(20),
	billingPeriod: z.enum(["mensual", "anual"]).optional(),
	resetEmail: z.string().email().max(254).optional().or(z.literal("")),
	acceptTerms: z.literal(true),
	turnstileToken: z.string().optional(),
});

/** GET: si el alta pública está abierta (la página lo usa para mostrar el formulario o un aviso). */
export async function GET() {
	return NextResponse.json({ open: isRegistroAbierto(getEnv()) });
}

export async function POST(request: Request) {
	const env = getEnv();
	if (!isRegistroAbierto(env)) {
		return NextResponse.json({ error: "El registro todavía no está abierto.", code: "REGISTRO_CERRADO" }, { status: 403 });
	}
	if (isForeignBrowserRequest(request)) return NextResponse.json({ error: "Origen no válido" }, { status: 403 });
	let body: unknown;
	try {
		body = await readJsonBody(request, 16 * 1024);
	} catch (error) {
		return NextResponse.json({ error: "Solicitud no válida" }, { status: error instanceof RequestBodyTooLargeError ? 413 : 400 });
	}
	const parsed = registroSchema.safeParse(body);
	if (!parsed.success) {
		const terms = parsed.error.issues.some((issue) => issue.path[0] === "acceptTerms");
		return NextResponse.json({ error: terms ? "Acepta los términos para continuar." : "Revisa los datos del formulario.", code: "DATOS_INVALIDOS" }, { status: 400 });
	}
	if (!(await allowSignupAttempt(env, request))) {
		return NextResponse.json({ error: "Demasiados intentos. Espera un minuto.", code: "DEMASIADOS_INTENTOS" }, { status: 429, headers: { "Retry-After": "60" } });
	}
	if (!(await verifyTurnstileToken(env, request, parsed.data.turnstileToken))) {
		return NextResponse.json({ error: "No pudimos verificar que no eres un robot. Inténtalo de nuevo.", code: "VERIFICACION" }, { status: 400 });
	}

	let result: Awaited<ReturnType<typeof registrarEmpresa>>;
	try {
		result = await registrarEmpresa(env, { ...parsed.data, resetEmail: parsed.data.resetEmail || undefined });
	} catch (error) {
		if (error instanceof RegistroError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
		console.error("Falló el registro", error);
		return NextResponse.json({ error: "No pudimos crear tu cuenta. Inténtalo de nuevo en unos minutos.", code: "ERROR" }, { status: 500 });
	}

	// La cuenta queda con sesión iniciada; la respuesta lleva además el dominio y los registros DNS.
	return completeLogin(env, request, result.userId, { body: { registro: result, redirect: "/consola" } });
}

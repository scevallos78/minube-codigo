import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/api/auth";
import { ACCOUNTS_COOKIE, parseAccountTokens, resolveAccounts } from "@/lib/auth/accounts";
import { getEnv } from "@/lib/cloudflare";
import { readJsonBody } from "@/lib/http/request";
import { registerAppPush, removeAppPush } from "@/lib/push/app-push";
import { nativePushPlatforms } from "@/lib/push/native";

const token = z.string().min(32).max(4096).regex(/^[\w:.-]+$/);
const registrationSchema = z.object({
	platform: z.enum(["apns", "fcm"]),
	token,
	previousToken: token.optional(),
	environment: z.enum(["production", "sandbox"]).default("production"),
}).refine((value) => value.platform !== "apns" || /^[0-9a-fA-F]{32,200}$/.test(value.token));

/**
 * Los avisos de las apps de minube.biz (`mobile/`), que muestran esta web con la sesión de siempre. La app nativa de
 * clave de dispositivo usa `/api/mobile/push`.
 */
export async function GET(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	const { apns, fcm } = nativePushPlatforms(env);
	return NextResponse.json({ ios: apns, android: fcm }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	const parsed = registrationSchema.safeParse(await readJsonBody(request, 16 * 1024).catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Invalid registration" }, { status: 400 });
	const signedIn = await resolveAccounts(env, parseAccountTokens((await cookies()).get(ACCOUNTS_COOKIE)?.value));
	await registerAppPush(env, auth.user.id, parsed.data, [auth.user.id, ...signedIn.map((account) => account.userId)]);
	return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	const parsed = z.object({ token }).safeParse(await readJsonBody(request, 16 * 1024).catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Invalid registration" }, { status: 400 });
	await removeAppPush(env, auth.user.id, parsed.data.token);
	return NextResponse.json({ ok: true });
}

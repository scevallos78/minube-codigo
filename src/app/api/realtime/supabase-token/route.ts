import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { getEnv } from "@/lib/cloudflare";
import { getCurrentUser } from "@/lib/auth/cookies";
import { realtimeTopic, signRealtimeToken } from "@/lib/supabase/realtime";

export const dynamic = "force-dynamic";

/** Token corto para el canal privado de Supabase Realtime del usuario con sesión (minube.biz). */
export async function GET(request: Request) {
	const env = getEnv();
	const user = await getCurrentUser(env, request);
	if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	const secret = process.env.SUPABASE_JWT_SECRET?.trim();
	if (!secret) return NextResponse.json({ error: "Supabase Realtime no está configurado" }, { status: 503 });
	const [row] = await getDb(env).select({ authUserId: users.authUserId }).from(users).where(eq(users.id, user.id)).limit(1);
	if (!row?.authUserId) return NextResponse.json({ error: "Cuenta sin identidad de Supabase" }, { status: 409 });
	return NextResponse.json({ token: await signRealtimeToken(secret, row.authUserId), topic: realtimeTopic(user.id) }, { headers: { "Cache-Control": "no-store" } });
}

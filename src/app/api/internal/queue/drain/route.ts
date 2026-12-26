import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { drainInboundQueue } from "@/lib/multidominio/inbound";

function constantTimeEqual(a: string, b: string): boolean {
	const x = new TextEncoder().encode(a);
	const y = new TextEncoder().encode(b);
	let diff = x.length ^ y.length;
	for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
	return diff === 0;
}

/** Vacía la cola de entrada. Lo llaman pg_cron (pg_net) y la Edge Function `entrada`, con CRON_SECRET. */
export async function POST(request: Request) {
	const env = getEnv();
	const secret = ((env as unknown as Record<string, string | undefined>).CRON_SECRET ?? process.env.CRON_SECRET)?.trim();
	const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
	if (!secret || !constantTimeEqual(given, secret)) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
	const result = await drainInboundQueue(env);
	return NextResponse.json(result);
}

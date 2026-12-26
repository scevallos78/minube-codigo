import type { Metadata } from "next";
import { AuthGuard } from "@/components/auth/auth-guard";
import { getEnv } from "@/lib/cloudflare";
import { readAccessToken } from "@/lib/multidominio/access-link";
import { ActivarClient } from "./activar-client";

export const dynamic = "force-dynamic";

// El enlace lleva una credencial: que no se indexe ni salga en la cabecera Referer.
export const metadata: Metadata = { title: "Activa tu correo · minube.biz", robots: { index: false }, referrer: "no-referrer" };

export default async function ActivarPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
	const { token } = await searchParams;
	const value = typeof token === "string" ? token : "";
	const account = await readAccessToken(getEnv(), value);
	return (
		<AuthGuard mode="public" allowAuthenticated>
			<ActivarClient token={value} account={account} />
		</AuthGuard>
	);
}

import type { Metadata } from "next";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RegistroClient } from "./registro-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
	title: "Crea tu cuenta · minube.biz",
	description: "Prueba minube.biz 30 días gratis con el correo de tu dominio. Sin tarjeta.",
};

export default async function RegistroPage({ searchParams }: { searchParams: Promise<{ plan?: string; periodo?: string }> }) {
	const params = await searchParams;
	return (
		<AuthGuard mode="public">
			<RegistroClient planInicial={params.plan} periodoInicial={params.periodo} />
		</AuthGuard>
	);
}

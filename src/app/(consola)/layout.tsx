"use client";

import { AuthGuard } from "@/components/auth/auth-guard";
import { AppToaster } from "@/components/app-toaster";

/** Consola multidominio: la usan el superadmin y los admins de dominio (users.role = user). */
export default function ConsolaLayout({ children }: { children: React.ReactNode }) {
	return (
		<AuthGuard>
			<div className="min-h-dvh bg-canvas">{children}</div>
			<AppToaster />
		</AuthGuard>
	);
}

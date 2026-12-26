"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Check, Copy } from "@/components/icons";
import { AuthShell } from "@/components/auth/auth-shell";
import { TurnstileField } from "@/components/auth/turnstile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PLANES_REGISTRO, planDesdeParametro, type DnsRegistro, type PlanId } from "./planes";

type Resultado = {
	email: string;
	domain: { id: string; hostname: string };
	plan: PlanId;
	trialEndsAt: number;
	dnsRecords: DnsRegistro[];
};

const PROPOSITO: Record<string, string> = {
	recepcion: "Recibir correo",
	envio: "Rebotes de envío",
	spf: "SPF",
	dkim: "DKIM",
	dmarc: "DMARC",
};

export function RegistroClient({ planInicial, periodoInicial }: { planInicial?: string; periodoInicial?: string }) {
	const router = useRouter();
	const [abierto, setAbierto] = useState<boolean | null>(null);
	const [plan, setPlan] = useState<PlanId>(planDesdeParametro(planInicial));
	const [periodo, setPeriodo] = useState<"mensual" | "anual">(periodoInicial === "anual" ? "anual" : "mensual");
	const [dominio, setDominio] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [cargando, setCargando] = useState(false);
	const [turnstileReset, setTurnstileReset] = useState(0);
	const [resultado, setResultado] = useState<Resultado | null>(null);
	const [copiado, setCopiado] = useState<number | null>(null);

	useEffect(() => {
		fetch("/api/registro").then((res) => res.json()).then((data: unknown) => setAbierto(!!(data as { open?: boolean }).open)).catch(() => setAbierto(false));
	}, []);

	const limpiar = (valor: string) => valor.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
	const host = limpiar(dominio);

	async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		setCargando(true);
		setError(null);
		try {
			const res = await fetch("/api/registro", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				signal: AbortSignal.timeout(60_000),
				body: JSON.stringify({
					domain: limpiar(String(form.get("domain") ?? "")),
					localPart: form.get("localPart"),
					name: form.get("name"),
					company: form.get("company"),
					password: form.get("password"),
					resetEmail: form.get("resetEmail"),
					plan,
					billingPeriod: periodo,
					acceptTerms: form.get("acceptTerms") === "on",
					turnstileToken: form.get("turnstileToken") ?? undefined,
				}),
			});
			const data = (await res.json().catch(() => ({}))) as { error?: string; registro?: Resultado };
			if (!res.ok || !data.registro) {
				setError(data.error ?? "No pudimos crear tu cuenta. Inténtalo de nuevo.");
				setTurnstileReset((value) => value + 1);
				return;
			}
			setResultado(data.registro);
		} catch {
			setError("No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.");
			setTurnstileReset((value) => value + 1);
		} finally {
			setCargando(false);
		}
	}

	async function copiar(texto: string, indice: number) {
		await navigator.clipboard?.writeText(texto).catch(() => undefined);
		setCopiado(indice);
		setTimeout(() => setCopiado((actual) => (actual === indice ? null : actual)), 1500);
	}

	if (resultado) {
		const fin = new Date(resultado.trialEndsAt * 1000).toLocaleDateString("es", { day: "numeric", month: "long", year: "numeric" });
		return (
			<AuthShell
				icon={Check}
				title="Tu cuenta está lista"
				description={<>Entraste como <strong>{resultado.email}</strong>. Tu prueba del plan {PLANES_REGISTRO[resultado.plan].nombre} dura hasta el {fin}.</>}
				steps={[{ label: "Cuenta", active: false }, { label: "DNS", active: true }, { label: "Correo", active: false }]}
			>
				<div className="space-y-4">
					<p className="text-sm text-neutral-700">
						Para que el correo de <strong>{resultado.domain.hostname}</strong> llegue aquí, agrega estos registros en el DNS de tu dominio
						(donde lo compraste: GoDaddy, Namecheap, Cloudflare u otro). Puedes hacerlo ahora o después desde la consola.
					</p>
					<ul className="space-y-2" aria-label="Registros DNS">
						{resultado.dnsRecords.map((registro, indice) => (
							<li key={`${registro.type}-${registro.name}-${indice}`} className="rounded-xl border border-neutral-200 p-3 text-xs">
								<div className="mb-1 flex items-center justify-between gap-2">
									<span className="font-semibold text-neutral-800">{registro.type} · {PROPOSITO[registro.purpose] ?? registro.purpose}</span>
									<button type="button" onClick={() => copiar(registro.value, indice)} className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-neutral-600 hover:bg-neutral-100" aria-label={`Copiar valor del registro ${registro.type} ${registro.name}`}>
										{copiado === indice ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
										{copiado === indice ? "Copiado" : "Copiar"}
									</button>
								</div>
								<div className="break-all text-neutral-600"><span className="text-neutral-400">Nombre:</span> {registro.name}</div>
								<div className="break-all text-neutral-600"><span className="text-neutral-400">Valor:</span> {registro.value}{registro.priority != null ? ` (prioridad ${registro.priority})` : ""}</div>
							</li>
						))}
					</ul>
					<p className="text-xs text-neutral-500">Si ya usas otro correo en este dominio, cambiar el registro MX lo traslada a minube.biz. Hazlo cuando estés listo para mudarte.</p>
					<Button type="button" className="h-11 w-full rounded-full" onClick={() => { router.replace("/consola"); router.refresh(); }}>
						Ir a mi consola
					</Button>
				</div>
			</AuthShell>
		);
	}

	return (
		<AuthShell
			icon={Building2}
			title="Prueba minube.biz 30 días gratis"
			description="Correo con el dominio de tu empresa. Sin tarjeta y sin pagar por persona."
			footer={
				<span className="text-sm text-neutral-500">
					¿Ya tienes cuenta? <Link href="/login" className="font-medium text-neutral-800 hover:underline">Entra aquí</Link>
				</span>
			}
		>
			{abierto === false ? (
				<p role="status" className="rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-900">
					El registro abre muy pronto. Mientras tanto, escríbenos desde <a className="underline" href="https://minube.biz">minube.biz</a> y te damos acceso a la prueba.
				</p>
			) : (
				<form onSubmit={onSubmit} className="space-y-5">
					<fieldset className="space-y-2">
						<legend className="mb-1 text-sm font-medium text-neutral-800">Plan</legend>
						<div className="grid gap-2">
							{(Object.keys(PLANES_REGISTRO) as PlanId[]).map((id) => {
								const info = PLANES_REGISTRO[id];
								return (
									<label key={id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${plan === id ? "border-[#0f6b62] bg-[#0f6b62]/5" : "border-neutral-200"}`}>
										<input type="radio" name="plan" value={id} checked={plan === id} onChange={() => setPlan(id)} className="mt-1 accent-[#0f6b62]" />
										<span className="flex-1">
											<span className="flex items-baseline justify-between gap-2">
												<span className="font-semibold text-neutral-900">{info.nombre}</span>
												<span className="text-neutral-700">USD {periodo === "anual" ? info.anual : info.mensual} {periodo === "anual" ? "al año" : "al mes"}</span>
											</span>
											<span className="block text-xs text-neutral-500">{info.resumen}</span>
										</span>
									</label>
								);
							})}
						</div>
						<div className="flex items-center gap-2 text-xs text-neutral-600" role="radiogroup" aria-label="Forma de pago">
							<button type="button" role="radio" aria-checked={periodo === "mensual"} onClick={() => setPeriodo("mensual")} className={`rounded-full px-3 py-1 ${periodo === "mensual" ? "bg-neutral-900 text-white" : "bg-neutral-100"}`}>Mensual</button>
							<button type="button" role="radio" aria-checked={periodo === "anual"} onClick={() => setPeriodo("anual")} className={`rounded-full px-3 py-1 ${periodo === "anual" ? "bg-neutral-900 text-white" : "bg-neutral-100"}`}>Anual (2 meses gratis)</button>
						</div>
						<p className="text-xs text-neutral-500">Precio por dominio, con usuarios y buzones ilimitados. Hoy no se cobra nada: eliges cómo pagar al final de la prueba.</p>
					</fieldset>

					<div className="space-y-2">
						<Label htmlFor="domain">Dominio de tu empresa</Label>
						<Input id="domain" name="domain" placeholder="tuempresa.com" autoComplete="off" autoCapitalize="none" spellCheck={false} required value={dominio} onChange={(event) => setDominio(event.target.value)} />
					</div>
					<div className="space-y-2">
						<Label htmlFor="company">Nombre de la empresa (opcional)</Label>
						<Input id="company" name="company" autoComplete="organization" />
					</div>
					<div className="space-y-2">
						<Label htmlFor="name">Tu nombre</Label>
						<Input id="name" name="name" autoComplete="name" required />
					</div>
					<div className="space-y-2">
						<Label htmlFor="localPart">Tu correo</Label>
						<div className="flex items-center gap-2">
							<Input id="localPart" name="localPart" placeholder="tu.nombre" autoComplete="off" autoCapitalize="none" spellCheck={false} required className="flex-1" />
							<span className="max-w-[45%] truncate text-sm text-neutral-600">@{host || "tuempresa.com"}</span>
						</div>
						<p className="text-xs text-neutral-500">Con esta dirección entras y administras tu dominio.</p>
					</div>
					<div className="space-y-2">
						<Label htmlFor="password">Contraseña</Label>
						<Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
						<p className="text-xs text-neutral-500">Al menos 10 caracteres, con letras y números.</p>
					</div>
					<div className="space-y-2">
						<Label htmlFor="resetEmail">Correo para recuperar tu cuenta</Label>
						<Input id="resetEmail" name="resetEmail" type="email" autoComplete="email" placeholder="otro@correo.com" />
						<p className="text-xs text-neutral-500">Uno que ya uses hoy, por si olvidas la contraseña antes de mover tu dominio.</p>
					</div>
					<label className="flex items-start gap-2 text-sm text-neutral-700">
						<input type="checkbox" name="acceptTerms" required className="mt-1 accent-[#0f6b62]" />
						<span>Acepto los términos del servicio y la política de privacidad de minube.biz.</span>
					</label>
					{error && (
						<p role="alert" className="rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</p>
					)}
					<TurnstileField resetSignal={turnstileReset} />
					<Button type="submit" className="h-11 w-full rounded-full px-6 active:scale-[0.98]" disabled={cargando || abierto === null}>
						{cargando ? "Creando tu cuenta…" : "Empezar mi prueba gratis"}
					</Button>
				</form>
			)}
		</AuthShell>
	);
}

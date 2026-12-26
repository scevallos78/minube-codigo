/** Planes del alta pública. */
export const PLANES_REGISTRO = {
	equipo: { nombre: "Equipo", mensual: 15, anual: 150, resumen: "Correo para uno o dos dominios. 50 GB por dominio." },
	empresa: { nombre: "Empresa", mensual: 35, anual: 350, resumen: "Recomendado. Correo, calendario, Drive y reservas. 300 GB por dominio." },
	agencia: { nombre: "Agencia", mensual: 22, anual: 220, resumen: "Para quien maneja los dominios de sus clientes. Desde 10 dominios." },
} as const;

export type PlanId = keyof typeof PLANES_REGISTRO;

export type DnsRegistro = { type: string; name: string; value: string; purpose: string; priority?: number | null };

export function planDesdeParametro(valor?: string): PlanId {
	const plan = (valor ?? "").toLowerCase();
	return plan in PLANES_REGISTRO ? (plan as PlanId) : "empresa";
}

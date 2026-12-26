import type { LicensePlan } from "./types";

export const LICENSE_PRODUCT_IDS: Record<Exclude<LicensePlan, "community">, string> = {
	pro: "ebafa58f-af9f-4b8a-a48d-6cfd44dd2053",
	team: "6e42b54c-3221-4f8f-93a7-bab494f9e224",
};

export const LICENSE_STATUS_CHANGED_EVENT = "mailflare:license-status-changed";

/**
 * minube.biz no usa las licencias de Mailflare (Paymug): el fork es AGPL y cobra por dominio.
 * Toda instalación cuenta como Team sin límite de cuentas, así que ninguna función queda
 * tras un candado ni se muestra «Mejorar plan» (B-03).
 */
export const MINUBE_SIN_LICENCIAS = true;

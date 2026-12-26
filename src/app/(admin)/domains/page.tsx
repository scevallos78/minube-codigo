import { redirect } from "next/navigation";

/**
 * Los dominios se agregan y administran en un solo lugar: la consola. Esta página heredada ofrecía
 * Cloudflare, Resend y SES y no mostraba el alta de SendGrid; se conserva la dirección para los
 * enlaces y favoritos que ya existen.
 */
export default function DomainsPage() {
	redirect("/consola");
}

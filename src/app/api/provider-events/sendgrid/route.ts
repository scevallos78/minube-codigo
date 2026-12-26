import { getEnv } from "@/lib/cloudflare";
import { connectorRoute } from "@/lib/mail-connectors/registry";

export const dynamic = "force-dynamic";

/** Event Webhook de SendGrid (rebotes y quejas). Público; el conector comprueba la firma ECDSA. */
export async function POST(request: Request) {
	return connectorRoute(getEnv(), "sendgrid", "events", { request });
}

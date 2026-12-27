import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacidad · minube.biz" };

const CONTACT = "soporte@minube.biz";

/** Política de privacidad pública: App Store y Google Play piden su dirección. Describe lo que el sistema hace hoy. */
export default function PrivacidadPage() {
	return (
		<main className="mx-auto max-w-2xl px-6 py-12 text-fg-body">
			<h1 className="text-2xl font-semibold text-fg">Política de privacidad de minube.biz</h1>
			<p className="mt-2 text-sm text-fg-muted">Vale para app.minube.biz y para las apps de iOS y Android. Última actualización: 26 de diciembre de 2026.</p>
			<div className="mt-8 space-y-6 text-sm leading-6 [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-fg [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
				<section>
					<h2>Qué datos guardamos</h2>
					<ul>
						<li>Tu cuenta: nombre, correo, foto si la subes, y tu contraseña cifrada de forma que nadie puede leerla.</li>
						<li>Tu contenido: correos, adjuntos, contactos, calendario, reservas y archivos.</li>
						<li>Seguridad: inicios de sesión, dirección IP y los dispositivos conectados.</li>
						<li>Teléfono: si aceptas los avisos, el identificador que Apple o Google dan a tu app para enviarlos.</li>
					</ul>
				</section>
				<section>
					<h2>Para qué los usamos</h2>
					<p>Para darte el servicio: recibir, enviar, ordenar y buscar tu correo, avisarte y proteger tu cuenta del spam y de accesos ajenos. No vendemos tus datos, no mostramos publicidad y no te seguimos en otras apps o sitios.</p>
				</section>
				<section>
					<h2>Quién más interviene</h2>
					<ul>
						<li>Supabase guarda la base de datos y gestiona el inicio de sesión.</li>
						<li>Vercel ejecuta el sistema y guarda los archivos.</li>
						<li>Twilio SendGrid envía y recibe los correos.</li>
						<li>Apple y Google entregan los avisos al teléfono. El de un correo solo dice que llegó uno nuevo: no lleva remitente, asunto ni texto. El de un evento del calendario solo dice cuándo es: no lleva su nombre ni el lugar.</li>
					</ul>
					<p className="mt-2">Si tu cuenta es de una empresa, quien administra su dominio puede crear, cambiar y borrar cuentas y buzones de ese dominio. El superadministrador del servicio puede consultar los correos de todas las cuentas, también los borrados; cada consulta queda registrada.</p>
				</section>
				<section>
					<h2>Permisos de la app</h2>
					<ul>
						<li>Avisos: para saber que llegó un correo o que se acerca un evento de tu calendario. Puedes apagarlos en Ajustes.</li>
						<li>Huella o rostro: solo si enciendes el bloqueo. La comprobación la hace el teléfono; nunca recibimos esos datos.</li>
						<li>Cámara, micrófono y fotos: solo cuando eliges adjuntar una foto o un video.</li>
					</ul>
				</section>
				<section id="eliminar">
					<h2>Conservar y eliminar</h2>
					<p>Guardamos tus datos mientras tu cuenta exista. Los correos enviados y recibidos se conservan además en un archivo: borrarlos de tu buzón, o eliminar la cuenta, no los quita de ahí. Para eliminar tu cuenta y su contenido, o para pedir que también se borren del archivo, pídelo a quien administra tu dominio o escribe a <a className="underline" href={`mailto:${CONTACT}`}>{CONTACT}</a> desde la dirección de la cuenta. También puedes pedirnos una copia o una corrección de tus datos.</p>
				</section>
				<section>
					<h2>Contacto</h2>
					<p><a className="underline" href={`mailto:${CONTACT}`}>{CONTACT}</a></p>
				</section>
			</div>
		</main>
	);
}

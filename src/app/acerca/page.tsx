import type { Metadata } from "next";

export const metadata: Metadata = { title: "Acerca de · minube.biz" };

const SOURCE_URL = process.env.NEXT_PUBLIC_SOURCE_URL || "https://github.com/scevallos78/minube-codigo";

/**
 * Aviso legal que pide la AGPL-3.0 (secciones 5d y 13): copyright, sin garantía, licencia y código fuente.
 * Es el único lugar de la interfaz donde aparece «Mailflare», como atribución y no como marca.
 */
export default function AcercaPage() {
	return (
		<main className="mx-auto max-w-2xl px-6 py-12 text-neutral-800">
			<h1 className="text-2xl font-semibold text-[#0f6b62]">minube.biz</h1>
			<p className="mt-2 text-neutral-600">Correo para empresas con varios dominios.</p>
			<section className="mt-8 space-y-4 text-sm leading-6">
				<p>
					minube.biz se basa en <strong>Mailflare</strong>, © Hieu Nguyen y colaboradores, publicado bajo la
					GNU Affero General Public License v3.0. Lo modificamos desde diciembre de 2026: varios dominios con
					aislamiento, Supabase y SendGrid. La lista completa de autores y cambios está en el archivo NOTICE.
				</p>
				<p>
					Este programa es software libre: puedes redistribuirlo y modificarlo según los términos de la
					AGPL-3.0. Se distribuye <strong>sin ninguna garantía</strong>, ni siquiera la implícita de
					comerciabilidad o de idoneidad para un propósito particular.
				</p>
				<ul className="list-disc pl-5">
					<li><a className="text-[#0f6b62] underline" href={SOURCE_URL} target="_blank" rel="noreferrer">Código fuente</a></li>
					<li><a className="text-[#0f6b62] underline" href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noreferrer">Licencia AGPL-3.0</a></li>
				</ul>
			</section>
		</main>
	);
}

import Link from "next/link";
import { guardPage, puedeEditarPagina } from "@/lib/api-guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { ENROLL_COLS, type EnrollmentRequest } from "@/lib/enroll";
import { RequestsTable } from "./RequestsTable";
import { ImportPayments } from "./ImportPayments";
import { Pagination, pagina, rango } from "@/components/Pagination";
import { PAYMENT_PROVIDER } from "@/lib/config";

export const metadata = { title: "Inscripciones" };
export const dynamic = "force-dynamic";

export default async function EnrollmentRequestsPage({ searchParams }: PageProps<"/leads/enrollments">) {
  const identity = await guardPage("leads", "/leads/enrollments");
  const sp = await searchParams;
  const page = pagina(sp);
  const [desde, hasta] = rango(page);
  const [pagRes, pend, progs, convs] = await Promise.all([
    supabaseAdmin().from("enrollment_requests").select(ENROLL_COLS, { count: "exact" }).order("created_at", { ascending: false }).range(desde, hasta),
    supabaseAdmin().from("enrollment_requests").select("id", { count: "exact", head: true }).eq("status", "completada"),
    supabaseAdmin().from("academic_programs").select("name").eq("active", true).order("name"),
    supabaseAdmin().from("agreements").select("institution").eq("active", true).order("institution"),
  ]);
  const programas = (progs.data ?? []).map((x) => x.name);
  const instituciones = (convs.data ?? []).map((x) => x.institution);
  const filas = (pagRes.data ?? []) as EnrollmentRequest[];
  const total = pagRes.count ?? filas.length;
  const pendientes = pend.count ?? 0;
  const href = (n: number) => (n > 1 ? `/leads/enrollments?page=${n}` : "/leads/enrollments");

  return (
    <div>
      <Link href="/leads" className="text-sm text-plum hover:underline">← Leads</Link>
      <div className="mt-2 mb-4 flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Fichas de inscripción</h1>
          <p className="text-sm text-slate-500">
            Las genera el bot cuando un prospecto decide inscribirse. Cada ficha tiene un código de pago (MOK-…) que el estudiante escribe como referencia en {PAYMENT_PROVIDER}. Importa el export de cobros y el ERP casa cada pago con su ficha; también puedes confirmar a mano tras verificarlo en la pasarela.
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          {pendientes > 0 && <span className="rounded bg-amber-100 text-amber-800 px-2 py-1">{pendientes} esperando pago</span>}
          {puedeEditarPagina(identity, "leads") && <ImportPayments proveedor={PAYMENT_PROVIDER} />}
        </div>
      </div>
      <RequestsTable filas={filas} canEdit={puedeEditarPagina(identity, "leads")} programas={programas} instituciones={instituciones} />
      <div className="mt-3"><Pagination page={page} total={total} href={href} /></div>
    </div>
  );
}

import Link from "next/link";
import { guardPage, puedeEditarPagina } from "@/lib/api-guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/db";
import { ENROLL_COLS, type EnrollmentRequest } from "@/lib/enroll";
import { RequestsTable } from "./RequestsTable";
import { ImportPayments } from "./ImportPayments";
import { PAYMENT_PROVIDER } from "@/lib/config";

export const metadata = { title: "Inscripciones" };
export const dynamic = "force-dynamic";

export default async function EnrollmentRequestsPage() {
  const identity = await guardPage("leads", "/leads/enrollments");
  const filas = await fetchAll<EnrollmentRequest>(
    supabaseAdmin().from("enrollment_requests").select(ENROLL_COLS).order("created_at", { ascending: false }),
  );
  const pendientes = filas.filter((f) => f.status === "completada").length;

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
      <RequestsTable filas={filas} canEdit={puedeEditarPagina(identity, "leads")} />
    </div>
  );
}

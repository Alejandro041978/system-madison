import { guardPage, puedeEditarPagina } from "@/lib/api-guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/db";
import { Pagination, pagina, rango } from "@/components/Pagination";
import { LeadsTable, type LeadRow } from "./LeadsTable";
import Link from "next/link";
import { ImportLeads, type AgreementRow } from "./ImportLeads";
import { AgreementsPanel } from "./AgreementsPanel";
import { AGREEMENT_COLS } from "@/lib/agreements";

export const metadata = { title: "Leads" };
export const dynamic = "force-dynamic";

export default async function LeadsPage({ searchParams }: PageProps<"/leads">) {
  const identity = await guardPage("leads", "/leads");
  const sp = await searchParams;
  const stage = typeof sp.stage === "string" ? sp.stage : "";
  const institution = typeof sp.institution === "string" ? sp.institution : "";
  const page = pagina(sp);
  const [desde, hasta] = rango(page);
  // Página de 10 (2026-12-29): la lista pasó de decenas a cientos con las listas por convenio.
  let q = supabaseAdmin().from("sales_leads")
    .select("id, bot_key, phone, name, email, program_interest, prior_studies, stage, qualified, notes, profession, age, employment, specialty_interest, consent, source, institution, created_at, updated_at", { count: "exact" })
    .order("updated_at", { ascending: false }).order("id").range(desde, hasta);
  let qStages = supabaseAdmin().from("sales_leads").select("stage, institution").order("id");
  if (stage) q = q.eq("stage", stage);
  if (institution) { q = q.eq("institution", institution); qStages = qStages.eq("institution", institution); }
  const [pagRes, convenios, instituciones, etapas] = await Promise.all([
    q,
    fetchAll<AgreementRow>(supabaseAdmin().from("agreements").select(AGREEMENT_COLS).order("institution")),
    fetchAll<{ institution: string | null }>(supabaseAdmin().from("sales_leads").select("institution").not("institution", "is", null).order("id")),
    fetchAll<{ stage: string; institution: string | null }>(qStages),
  ]);
  const leads = (pagRes.data ?? []) as LeadRow[];
  const total = pagRes.count ?? leads.length;
  const porInstitucion: Record<string, number> = {};
  for (const x of instituciones) if (x.institution) porInstitucion[x.institution] = (porInstitucion[x.institution] ?? 0) + 1;

  // Conteo por etapa sobre TODAS las filas del filtro de institución, no solo la página.
  const conteo: Record<string, number> = {};
  for (const l of etapas) conteo[l.stage] = (conteo[l.stage] ?? 0) + 1;
  const href = (n: number) => { const u = new URLSearchParams(); if (stage) u.set("stage", stage); if (institution) u.set("institution", institution); if (n > 1) u.set("page", String(n)); const qs = u.toString(); return `/leads${qs ? `?${qs}` : ""}`; };

  return (
    <div>
      <div className="flex items-end justify-between mb-6">
        <div>
          <h1 className="text-2xl font-semibold">Leads</h1>
          <p className="text-sm text-slate-500">Contactos que deja el bot de ventas. La etapa la mueve tu equipo comercial.</p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/leads/enrollments" className="rounded-md bg-plum text-white px-3 py-1.5 text-sm hover:bg-plum-dark">Fichas de inscripción y pagos</Link>
          {puedeEditarPagina(identity, "leads") && <ImportLeads convenios={convenios} />}
          <div className="text-sm text-slate-500">{leads.length} leads{stage ? ` en «${stage}»` : ""}{institution ? ` de «${institution}»` : ""}</div>
        </div>
      </div>
      <AgreementsPanel convenios={convenios} porInstitucion={porInstitucion} canEdit={puedeEditarPagina(identity, "leads")} />
      <LeadsTable rows={leads} stage={stage} conteo={conteo} canEdit={puedeEditarPagina(identity, "leads")} instituciones={Object.keys(porInstitucion).sort()} institution={institution} />
      <div className="mt-3"><Pagination page={page} total={total} href={href} /></div>
    </div>
  );
}

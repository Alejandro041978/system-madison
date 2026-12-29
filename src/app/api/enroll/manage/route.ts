import { NextResponse } from "next/server";
import { guardApi } from "@/lib/api-guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/db";
import { decidirFicha, editarFicha, importarCobros, ENROLL_COLS, type FilaCobro } from "@/lib/enroll";
import { DomainError } from "@/lib/enrollments";

/** Bandeja del equipo (page_key leads): listar y decidir fichas de inscripción. */
export async function GET(req: Request) {
  const g = await guardApi(req, "leads");
  if (!g.ok) return g.response;
  try {
    const filas = await fetchAll(
      supabaseAdmin().from("enrollment_requests").select(ENROLL_COLS).order("created_at", { ascending: false }),
    );
    return NextResponse.json(filas);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** PATCH {id, action: confirmar_pago | formalizar | anular | editar}. */
export async function PATCH(req: Request) {
  const g = await guardApi(req, "leads");
  if (!g.ok) return g.response;
  const b = await req.json().catch(() => null);
  if (!b?.id || !["confirmar_pago", "formalizar", "anular", "editar"].includes(b?.action)) {
    return NextResponse.json({ error: "id y action válidos son obligatorios" }, { status: 400 });
  }
  try {
    // editar {program_name?, institution?} (2026-12-29): programa y convenio desde la bandeja.
    if (b.action === "editar") return NextResponse.json(await editarFicha(b.id, { program_name: b.program_name, institution: b.institution }, g.identity.email));
    return NextResponse.json(await decidirFicha(b.id, b.action, g.identity.email));
  } catch (e) {
    if (e instanceof DomainError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/**
 * POST {action:'import_payments', rows:[{columna: valor…}], dry?} → casa los cobros
 * del export de Flywire con las fichas por su código MOK-XXXXXX (2026-12-28).
 * dry=true solo informa; sin dry registra y marca pagadas. Máx. 2.000 filas.
 */
export async function POST(req: Request) {
  const g = await guardApi(req, "leads");
  if (!g.ok) return g.response;
  const b = await req.json().catch(() => null);
  if (b?.action !== "import_payments" || !Array.isArray(b?.rows)) return NextResponse.json({ error: "action import_payments y rows son obligatorios" }, { status: 400 });
  if (b.rows.length === 0) return NextResponse.json({ error: "Sin filas" }, { status: 400 });
  if (b.rows.length > 2000) return NextResponse.json({ error: "Máximo 2.000 filas por importación" }, { status: 400 });
  try {
    const rows = (b.rows as unknown[]).map((r) => Object.fromEntries(Object.entries(r as Record<string, unknown>).map(([k, v]) => [String(k).slice(0, 80), String(v ?? "").slice(0, 300)]))) as FilaCobro[];
    return NextResponse.json(await importarCobros(rows, g.identity.email, b.dry !== false));
  } catch (e) {
    if (e instanceof DomainError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { guardApi } from "@/lib/api-guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/db";
import { AGREEMENT_COLS, normalizarInstitucion } from "@/lib/agreements";

/** GET → convenios (activos e inactivos), por institución. */
export async function GET(req: Request) {
  const g = await guardApi(req, "leads");
  if (!g.ok) return g.response;
  try {
    return NextResponse.json(await fetchAll(supabaseAdmin().from("agreements").select(AGREEMENT_COLS).order("institution")));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** POST {institution, offer, notes?} → crea o actualiza (por institución) el convenio. */
export async function POST(req: Request) {
  const g = await guardApi(req, "leads");
  if (!g.ok) return g.response;
  const b = await req.json().catch(() => null);
  const institution = normalizarInstitucion(b?.institution);
  const offer = String(b?.offer ?? "").trim();
  if (!institution || !offer) return NextResponse.json({ error: "Institución y oferta son obligatorias" }, { status: 400 });
  const importe = camposImporte(b);
  if ("error" in importe) return NextResponse.json({ error: importe.error }, { status: 400 });
  const { data, error } = await supabaseAdmin().from("agreements")
    .upsert({ institution, offer, notes: b?.notes?.trim() || null, active: true, created_by: g.identity.email, ...importe }, { onConflict: "institution" })
    .select(AGREEMENT_COLS).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data, { status: 201 });
}

/** PATCH {id, offer?, notes?, active?} */
export async function PATCH(req: Request) {
  const g = await guardApi(req, "leads");
  if (!g.ok) return g.response;
  const b = await req.json().catch(() => null);
  if (!b?.id) return NextResponse.json({ error: "Falta id" }, { status: 400 });
  const patch: Record<string, unknown> = {};
  if ("offer" in b) { const o = String(b.offer).trim(); if (!o) return NextResponse.json({ error: "La oferta no puede quedar vacía" }, { status: 400 }); patch.offer = o; }
  if ("notes" in b) patch.notes = b.notes?.trim() || null;
  if ("active" in b) patch.active = !!b.active;
  const importe = camposImporte(b);
  if ("error" in importe) return NextResponse.json({ error: importe.error }, { status: 400 });
  Object.assign(patch, importe);
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: "Nada que actualizar" }, { status: 400 });
  const { data, error } = await supabaseAdmin().from("agreements").update(patch).eq("id", b.id).select(AGREEMENT_COLS).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

/**
 * Importe del convenio (SQL 016): price (total), installments (1 = pago único),
 * installment_amount (importe de cada cuota) y currency. Solo se tocan las claves presentes.
 */
function camposImporte(b: Record<string, unknown>): Record<string, unknown> | { error: string } {
  const out: Record<string, unknown> = {};
  if (b.installment_months !== undefined && b.installment_months !== null && b.installment_months !== "") {
    const n = Number(b.installment_months);
    if (!Number.isInteger(n) || n < 1 || n > 12) return { error: "Meses entre cuotas: entero de 1 a 12" };
    out.installment_months = n;
  }
  const num = (v: unknown) => { const n = Number(String(v).replace(",", ".")); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; };
  if ("price" in b) { if (b.price === "" || b.price == null) out.price = null; else { const n = num(b.price); if (n == null) return { error: "Importe inválido" }; out.price = n; } }
  if ("installments" in b) { const n = Number(b.installments); if (!Number.isInteger(n) || n < 1 || n > 12) return { error: "Las cuotas deben ser un entero entre 1 y 12" }; out.installments = n; }
  if ("installment_amount" in b) { if (b.installment_amount === "" || b.installment_amount == null) out.installment_amount = null; else { const n = num(b.installment_amount); if (n == null) return { error: "Importe de cuota inválido" }; out.installment_amount = n; } }
  if ("currency" in b) out.currency = String(b.currency ?? "USD").trim().toUpperCase().slice(0, 3) || "USD";
  return out;
}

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
  const { data, error } = await supabaseAdmin().from("agreements")
    .upsert({ institution, offer, notes: b?.notes?.trim() || null, active: true, created_by: g.identity.email }, { onConflict: "institution" })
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
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: "Nada que actualizar" }, { status: 400 });
  const { data, error } = await supabaseAdmin().from("agreements").update(patch).eq("id", b.id).select(AGREEMENT_COLS).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

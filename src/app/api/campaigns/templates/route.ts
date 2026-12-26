import { NextResponse } from "next/server";
import { guardApi } from "@/lib/api-guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { crearPlantilla, solicitarAprobacion, estadoAprobacion } from "@/lib/twilio";

const COLS = "id, key, language, content_sid, variables, bot_key, body_preview, active, approval_status, approval_reason, approval_checked_at, created_at";

/** Plantillas de WhatsApp (los ContentSid aprobados en Twilio/Meta). */
export async function GET(req: Request) {
  const g = await guardApi(req, "campaigns");
  if (!g.ok) return g.response;
  const { data, error } = await supabaseAdmin().from("whatsapp_templates").select(COLS).order("key");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

/**
 * POST. Dos modos:
 *  - {key, content_sid, body_preview, language?, bot_key?}: registrar una plantilla ya aprobada en Twilio.
 *  - {key, body_preview, language?, bot_key?, category?, submit: true}: crearla en Twilio desde el ERP,
 *    enviarla a aprobación de Meta y guardarla como pendiente (2026-12-26). Las variables {{n}} del
 *    texto se declaran con valores de ejemplo, que Meta exige para revisar.
 */
export async function POST(req: Request) {
  const g = await guardApi(req, "campaigns");
  if (!g.ok) return g.response;
  const b = await req.json().catch(() => null);
  const key = String(b?.key ?? "").trim().toLowerCase().replace(/[^a-z0-9_]/g, "_");
  let content_sid = String(b?.content_sid ?? "").trim();
  const body_preview = String(b?.body_preview ?? "").trim();
  const language = b?.language?.trim() || "es";
  let approval: { status: string | null; reason: string | null } = { status: null, reason: null };

  if (b?.submit === true) {
    if (!key || !body_preview) return NextResponse.json({ error: "key y texto de la plantilla son obligatorios" }, { status: 400 });
    const posiciones = [...new Set([...body_preview.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1]))];
    const ejemplos: Record<string, string> = {};
    for (const n of posiciones) ejemplos[n] = n === "1" ? "María" : `ejemplo${n}`;
    const creada = await crearPlantilla({ nombre: key, body: body_preview, language, variables: ejemplos });
    if (!creada.ok || !creada.sid) return NextResponse.json({ error: `Twilio no creó la plantilla: ${creada.error}` }, { status: 502 });
    content_sid = creada.sid;
    const env = await solicitarAprobacion(content_sid, key, b?.category === "UTILITY" ? "UTILITY" : "MARKETING");
    approval = env.ok ? { status: env.status ?? "pending", reason: null } : { status: "unsubmitted", reason: env.error ?? null };
  } else if (!key || !content_sid.startsWith("HX")) {
    return NextResponse.json({ error: "key y content_sid (empieza por HX, de Twilio Content) son obligatorios" }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin().from("whatsapp_templates").insert({
    key, content_sid, language,
    bot_key: b?.bot_key || "ventas", body_preview: body_preview || null,
    approval_status: approval.status, approval_reason: approval.reason,
    approval_checked_at: approval.status ? new Date().toISOString() : null,
    active: b?.submit === true ? approval.status === "approved" : true,
  }).select(COLS).single();
  if (error) {
    if (error.code === "23505") return NextResponse.json({ error: "Ya existe una plantilla con esa key e idioma para ese bot" }, { status: 409 });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json(data, { status: 201 });
}

/** PATCH {id, ...} */
export async function PATCH(req: Request) {
  const g = await guardApi(req, "campaigns");
  if (!g.ok) return g.response;
  const b = await req.json().catch(() => null);
  if (!b?.id) return NextResponse.json({ error: "Falta id" }, { status: 400 });
  const patch: Record<string, unknown> = {};
  // {id, action:'refresh'} → consulta a Twilio el estado de aprobación; al aprobarse, la plantilla se activa sola.
  if (b.action === "refresh") {
    const { data: t } = await supabaseAdmin().from("whatsapp_templates").select("content_sid").eq("id", b.id).maybeSingle();
    if (!t) return NextResponse.json({ error: "Plantilla no encontrada" }, { status: 404 });
    const est = await estadoAprobacion(t.content_sid);
    if (!est.ok) return NextResponse.json({ error: est.error }, { status: 502 });
    patch.approval_status = est.status; patch.approval_reason = est.reason; patch.approval_checked_at = new Date().toISOString();
    if (est.status === "approved") patch.active = true;
    if (est.status === "rejected" || est.status === "disabled") patch.active = false;
  }
  if ("key" in b) patch.key = String(b.key).trim();
  if ("content_sid" in b) patch.content_sid = String(b.content_sid).trim();
  if ("body_preview" in b) patch.body_preview = b.body_preview?.trim() || null;
  if ("language" in b) patch.language = String(b.language).trim() || "es";
  if ("active" in b) patch.active = !!b.active;
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: "Nada que actualizar" }, { status: 400 });
  const { data, error } = await supabaseAdmin().from("whatsapp_templates").update(patch).eq("id", b.id).select(COLS).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

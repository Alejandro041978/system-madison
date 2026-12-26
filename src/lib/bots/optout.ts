import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * BAJA por WhatsApp (2026-12-26). La plantilla de apertura de campañas
 * ofrece «responde BAJA». Política de Meta: una petición de no recibir más
 * mensajes se respeta de inmediato. Aquí se detecta antes de pasar por el
 * modelo (no depende de que el bot "entienda"), se revoca el consentimiento,
 * el lead pasa a descartado y se excluye de cualquier cola pendiente.
 * Un dato, una función: el consentimiento solo se revoca aquí o a mano en /leads.
 */

const PATRONES = [
  /^baja\b/, /^stop\b/, /^salir\b/, /^cancelar\b/, /^unsubscribe\b/,
  /no (me )?(escrib|envi|mand)/, /no quiero (recibir|que me escrib|mas mensajes)/,
  /dej(a|en)(me|nos)? de (escrib|envi|mand)/, /borr(a|en)me/, /elimin(a|en)me/, /quit(a|en)me de/,
];

/** Normaliza (minúsculas, sin acentos ni puntuación) y busca una petición explícita de baja. Solo en mensajes cortos: un párrafo largo no es una baja. */
export function esBaja(texto: string): boolean {
  const t = texto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9ñ\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 80) return false;
  return PATRONES.some((re) => re.test(t));
}

export const MENSAJE_BAJA = "Entendido, no te volveremos a escribir por aquí. Gracias por tu tiempo. Si algún día quieres información, escríbenos tú y te atenderemos con gusto.";

/** Aplica la baja: consent=false, etapa descartado, nota con fecha, y excluye sus envíos pendientes en campañas. Idempotente. */
export async function procesarBaja(botKey: string, phone: string): Promise<{ lead: boolean; excluidos: number }> {
  const db = supabaseAdmin();
  const fecha = new Date().toISOString().slice(0, 10);
  const { data: lead } = await db.from("sales_leads").select("id, notes").eq("bot_key", botKey).eq("phone", phone).maybeSingle();
  if (!lead) {
    // Sin ficha previa: se crea descartada para que ninguna lista futura lo reactive sin revisarlo.
    await db.from("sales_leads").upsert({ bot_key: botKey, phone, consent: false, stage: "descartado", notes: `Baja por WhatsApp ${fecha}` }, { onConflict: "bot_key,phone" });
    return { lead: false, excluidos: 0 };
  }
  const notas = [lead.notes, `Baja por WhatsApp ${fecha}`].filter(Boolean).join(" · ");
  await db.from("sales_leads").update({ consent: false, stage: "descartado", notes: notas }).eq("id", lead.id);
  const { data: exc } = await db.from("campaign_recipients")
    .update({ status: "excluido", error_detail: `Baja por WhatsApp ${fecha}` })
    .eq("lead_id", lead.id).eq("status", "pendiente").select("id");
  return { lead: true, excluidos: exc?.length ?? 0 };
}

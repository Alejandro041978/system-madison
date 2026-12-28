import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * CONVENIOS por institución (2026-12-24, SQL 014).
 * Las listas de interesados llegan de instituciones aliadas con una oferta
 * pactada. El contacto guarda `institution`; aquí vive la oferta que el
 * bot de ventas debe presentar. Un dato, una función: cualquier pantalla o
 * bot que necesite la oferta de un convenio pasa por `convenioDe`.
 */

export type Agreement = {
  id: string; institution: string; offer: string; notes: string | null; active: boolean;
  /** Importe total del convenio (SQL 016). null = el ERP cobra la tarifa general. */
  price: number | null; installments: number; installment_amount: number | null; currency: string; installment_months: number;
  created_by: string | null; created_at: string; updated_at: string;
};
export const AGREEMENT_COLS = "id, institution, offer, notes, active, price, installments, installment_amount, currency, installment_months, created_by, created_at, updated_at";

/** Nombre de institución normalizado: espacios colapsados, sin bordes. Se empareja por igualdad exacta. */
export function normalizarInstitucion(s: string | null | undefined): string | null {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t || null;
}

/** Convenio ACTIVO de una institución, o null. */
export async function convenioDe(institution: string | null | undefined): Promise<Agreement | null> {
  const inst = normalizarInstitucion(institution);
  if (!inst) return null;
  const { data } = await supabaseAdmin().from("agreements").select(AGREEMENT_COLS).eq("institution", inst).eq("active", true).maybeSingle();
  return (data as Agreement) ?? null;
}

/** Bloque para el system prompt del bot de ventas cuando el contacto viene de una institución. */
export function bloqueConvenio(institution: string, convenio: Agreement | null): string {
  if (!convenio) {
    return `\n\nCONVENIO: este contacto viene de la lista de «${institution}». No hay una oferta específica registrada para esa institución: aplica la oferta general y, si pregunta por condiciones especiales, indícale que el equipo se las confirmará en info@madisonok.com.`;
  }
  return `\n\nCONVENIO CON «${convenio.institution}»: este contacto viene de esa institución y tiene derecho a la oferta por convenio. Preséntala con naturalidad en cuanto hable del curso o del precio, mencionando que es por el convenio con su institución, y aplícala en lugar de la tarifa general. No inventes condiciones que no estén aquí. Oferta por convenio: ${convenio.offer}`;
}

/**
 * Institución por correo (2026-12-28). Caso real: el WhatsApp de un alumno de
 * Neumann llegó con un identificador opaco (whatsapp:PE.9065…) en vez de su
 * número, así que no casó con el +51… de la lista. Cuando el lead actual no
 * tiene institución pero da un correo que SÍ está en una lista importada, se
 * adopta esa institución (el correo es un identificador, no un nombre).
 * Devuelve la institución adoptada o null.
 */
export async function adoptarInstitucionPorCorreo(botKey: string, phone: string, email: string | null | undefined): Promise<string | null> {
  const mail = (email ?? "").trim().toLowerCase();
  if (!mail) return null;
  const { data: yo } = await supabaseAdmin().from("sales_leads").select("id, institution").eq("bot_key", botKey).eq("phone", phone).maybeSingle();
  if (!yo || yo.institution) return yo?.institution ?? null;
  const { data: otro } = await supabaseAdmin().from("sales_leads").select("institution").eq("bot_key", botKey).ilike("email", mail)
    .not("institution", "is", null).neq("id", yo.id).limit(1).maybeSingle();
  if (!otro?.institution) return null;
  await supabaseAdmin().from("sales_leads").update({ institution: otro.institution, notes: `Institución adoptada por correo ${mail} (${new Date().toISOString().slice(0, 10)})` }).eq("id", yo.id);
  console.info(`[convenio] ${phone} adopta institución «${otro.institution}» por correo`);
  return otro.institution;
}

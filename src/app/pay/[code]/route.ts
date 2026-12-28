import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { enlacePago, hayEnlacePago } from "@/lib/payment-link";
import { APP_CURRENCY, APP_URL } from "@/lib/config";
import { ENROLL_COLS, type EnrollmentRequest } from "@/lib/enroll";

/**
 * /pay/MOK-XXXXXX[?plan=cuota] → redirección al enlace de Flywire de esa ficha
 * (2026-12-28). Caso real: el bot, al escribir la URL larga de Flywire por
 * WhatsApp, la «acortó» y perdió read_only y los datos del pagador. Con un
 * enlace corto del ERP el bot no tiene nada que recortar y el enlace final lo
 * construye siempre el servidor (un dato, una función: payment-link.ts).
 * Pública: el código solo lo conoce el estudiante; no expone más que el
 * enlace de pago con sus propios datos.
 */
export async function GET(req: Request, ctx: RouteContext<"/pay/[code]">) {
  const { code } = await ctx.params;
  const codigo = (code ?? "").toUpperCase();
  if (!/^MOK-[A-Z0-9]{6}$/.test(codigo) || !hayEnlacePago()) return NextResponse.redirect(`${APP_URL}/enroll/invalid`);
  const { data } = await supabaseAdmin().from("enrollment_requests").select(ENROLL_COLS).eq("payment_code", codigo).maybeSingle();
  const f = data as EnrollmentRequest | null;
  if (!f || f.status === "anulada" || !f.amount_due) return NextResponse.redirect(`${APP_URL}/enroll/invalid`);
  const plan = new URL(req.url).searchParams.get("plan");
  const importe = plan === "cuota" && f.installments > 1 && f.installment_amount ? f.installment_amount : f.amount_due;
  const url = enlacePago({ payment_code: codigo, currency: f.currency ?? APP_CURRENCY, full_name: f.full_name, email: f.email, phone: f.phone }, importe);
  return NextResponse.redirect(url, 302);
}

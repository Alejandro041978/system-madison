import { validarWebhook, twiml } from "@/lib/twilio";
import { botPorNumero, procesarMensaje } from "@/lib/bots/engine";

/**
 * Webhook de WhatsApp (Twilio). Público a propósito: la autenticidad la da
 * la firma HMAC de Twilio + AccountSid (validarWebhook); el proxy lo deja
 * pasar sin sesión (está bajo /api/whatsapp, no es ruta de gestión).
 *
 * En desarrollo, sin dominio público, se acepta la cabecera
 * x-dev-secret: CRON_SECRET para poder simular peticiones (2026-08-23).
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const params: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(raw)) params[k] = v;

  // URL pública que Twilio firmó (detrás del proxy de Vercel el host llega en x-forwarded-*).
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  const publicUrl = `${proto}://${host}${url.pathname}`;

  const devBypass = !!process.env.CRON_SECRET && req.headers.get("x-dev-secret") === process.env.CRON_SECRET;
  if (!devBypass) {
    const v = validarWebhook(publicUrl, params, req.headers.get("x-twilio-signature"));
    if (!v.ok) {
      console.warn("[webhook] rechazado:", v.motivo);
      return new Response("Forbidden", { status: 403 });
    }
  }

  const to = params.To ?? "";
  // Identidad del remitente (2026-12-28). Caso real: un mensaje llegó con
  // From = whatsapp:PE.906592435810427 (identificador opaco, no un número) y
  // no casó con el teléfono +51… de la lista importada. Twilio manda además
  // WaId (el número sin «+»): si From no es E.164 y WaId sí, se usa WaId.
  // Un dato, una función: el teléfono del cliente sale solo de aquí.
  let from = (params.From ?? "").replace("whatsapp:", "");
  const waId = (params.WaId ?? "").replace(/\D/g, "");
  if (!/^\+\d{8,15}$/.test(from)) {
    if (/^\d{8,15}$/.test(waId)) { console.info(`[webhook] From no es E.164 (${from}); se usa WaId +${waId}`); from = `+${waId}`; }
    else console.warn(`[webhook] From no es E.164 (${from}) y WaId tampoco (${params.WaId ?? "ausente"}): el remitente no se puede casar por teléfono`);
  }
  const body = (params.Body ?? "").trim();
  const numMedia = Number(params.NumMedia ?? "0");

  const bot = await botPorNumero(to);
  if (!bot || !bot.active) {
    console.warn(`[webhook] sin bot activo para ${to}`);
    return twiml(); // 200 vacío: Twilio no reintenta
  }
  if (!from) return twiml();

  // Media: se anota para el modelo; la descarga autenticada llega con el helpdesk.
  const notaMedia = numMedia > 0 ? `[El cliente adjuntó ${numMedia} archivo(s): ${params.MediaContentType0 ?? "desconocido"}]` : null;
  if (!body && !notaMedia) return twiml();

  const textos = await procesarMensaje(bot, from, body, notaMedia);
  return twiml(...textos);
}

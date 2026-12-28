import "server-only";
import { FLYWIRE_RECIPIENT, FLYWIRE_REFERENCE_FIELD, FLYWIRE_DEMO, PAYMENT_URL } from "@/lib/config";

/**
 * ENLACE DE PAGO por ficha (2026-12-28). Un dato, una función: aquí se
 * construye el enlace que ven la ficha pública y el bot.
 *
 * Flywire «Intelligent Link» (IL-Payment), según su documentación
 * (developers.flywire.com › Pay by Link › Intelligent Links, dic. 2026):
 *   https://payment.flywire.com/pay/payment?recipient=<portal>&amount=<subunidades>
 *     &sender_first_name=…&sender_last_name=…&sender_email=…&sender_phone=…
 *     &<campo_del_portal>=<MOK-XXXXXX>&read_only=amount,<campo_del_portal>&callback_id=<MOK-XXXXXX>
 *  - `recipient`: código del portal (3 letras o 5 alfanuméricos).
 *  - `amount`: en la moneda de facturación del portal y en SUBUNIDADES
 *    (USD: centavos; 99.90 → 9990). Mínimo por defecto 50.00.
 *  - El código de pago va en un campo dinámico del portal (FLYWIRE_REFERENCE_FIELD,
 *    p. ej. student_id) y se bloquea con read_only para que el estudiante no lo cambie;
 *    ese campo es el que luego aparece en el export y permite casar el cobro.
 *  - `callback_id`: referencia externa que Flywire devuelve en sus notificaciones.
 * Sin FLYWIRE_RECIPIENT se usa PAYMENT_URL fijo (otras pasarelas); sin nada, no hay enlace.
 */

const SIN_DECIMALES = new Set(["JPY", "KRW", "CLP", "VND", "XOF", "XAF", "PYG", "UGX", "ISK"]);
function subunidades(importe: number, moneda: string): number {
  return Math.round(importe * (SIN_DECIMALES.has(moneda.toUpperCase()) ? 1 : 100));
}

export type DatosPago = {
  payment_code: string; currency: string;
  full_name?: string | null; email?: string | null; phone?: string | null;
};

export function hayEnlacePago(): boolean {
  return !!FLYWIRE_RECIPIENT || !!PAYMENT_URL;
}

/** Enlace para pagar `importe` con los datos de la ficha. Devuelve "" si no hay pasarela configurada. */
export function enlacePago(d: DatosPago, importe: number): string {
  if (!FLYWIRE_RECIPIENT) return PAYMENT_URL;
  const base = FLYWIRE_DEMO ? "https://payment.demo.flywire.com/pay/payment" : "https://payment.flywire.com/pay/payment";
  const q = new URLSearchParams();
  q.set("recipient", FLYWIRE_RECIPIENT);
  q.set("amount", String(subunidades(importe, d.currency)));
  const nombre = (d.full_name ?? "").trim().split(/\s+/).filter(Boolean);
  if (nombre.length >= 2) { q.set("sender_first_name", nombre[0]); q.set("sender_last_name", nombre.slice(1).join(" ")); }
  else if (nombre.length === 1) q.set("sender_first_name", nombre[0]);
  if (d.email) q.set("sender_email", d.email);
  if (d.phone && /^\+\d{8,15}$/.test(d.phone)) q.set("sender_phone", d.phone);  // Flywire exige + y código de país; un id opaco rompería el formulario
  q.set(FLYWIRE_REFERENCE_FIELD, d.payment_code);
  q.set("read_only", `amount,${FLYWIRE_REFERENCE_FIELD}`);
  q.set("callback_id", d.payment_code);
  return `${base}?${q.toString()}`;
}

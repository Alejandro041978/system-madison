/**
 * Parámetros de la institución (2026-10-06). Todo lo que en el proyecto de
 * origen era una decisión de negocio fija (nombre, moneda, tasas, pasarela)
 * vive aquí y se lee de variables de entorno. Sin valor configurado, las
 * tasas son 0 y los flujos que dependían de un pago no lo exigen.
 *
 * Un dato, una función: ninguna pantalla ni librería escribe estos valores
 * por su cuenta; todas importan de aquí.
 */

const num = (v: string | undefined, def = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : def;
};

/** Nombre de la institución tal como se muestra (sidebar, login, bots, correos). */
export const APP_NAME = process.env.APP_NAME?.trim() || "Madison OK";

/** Moneda por defecto de tarifas y cargos (ISO 4217). */
export const APP_CURRENCY = (process.env.APP_CURRENCY?.trim() || "EUR").toUpperCase().slice(0, 3);

/** Tasa del trámite «Retorno» tras un retiro. 0 = el retorno no exige pago. */
export const RETORNO_FEE = num(process.env.RETORNO_FEE, 0);

/** Importe de la matrícula que paga el prospecto al completar la ficha pública. 0 = sin paso de pago en línea. */
export const MATRICULA_FEE = num(process.env.MATRICULA_FEE, 0);

/** Enlace de pago FIJO (pasarelas sin enlace dinámico). Con Flywire se ignora: el enlace se construye por ficha (src/lib/payment-link.ts). */
export const PAYMENT_URL = process.env.PAYMENT_URL?.trim() || "";

/** Flywire (2026-12-28): código del portal de cobranzas (`recipient`, 3 letras o 5 alfanuméricos). Vacío = sin Flywire. */
export const FLYWIRE_RECIPIENT = (process.env.FLYWIRE_RECIPIENT?.trim() || "").toUpperCase();
/** Nombre interno del campo del portal de Flywire donde va el código de pago (aparece en el export de cobros). */
export const FLYWIRE_REFERENCE_FIELD = process.env.FLYWIRE_REFERENCE_FIELD?.trim() || "student_id";
/** FLYWIRE_DEMO=1 → portal de pruebas (payment.demo.flywire.com). */
export const FLYWIRE_DEMO = process.env.FLYWIRE_DEMO === "1";

/** Nombre de la pasarela de pago, para los textos (ej. «Flywire», «Stripe»). */
export const PAYMENT_PROVIDER = process.env.PAYMENT_PROVIDER?.trim() || "la pasarela de pago";

/**
 * URL pública de la app (enlaces que salen por WhatsApp y correo).
 * Orden: NEXT_PUBLIC_APP_URL → URL de producción que Vercel expone sola
 * (VERCEL_PROJECT_PRODUCTION_URL, sin esquema) → localhost.
 * 2026-11-05: una invitación salió con http://localhost:3000 porque la
 * variable no estaba definida en Vercel; el respaldo evita repetirlo.
 */
export const APP_URL = (
  process.env.NEXT_PUBLIC_APP_URL?.trim()
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "")
  || "http://localhost:3000"
).replace(/\/$/, "");

/** Formato de importe con la moneda configurada. */
export const money = (n: number, cur = APP_CURRENCY) =>
  n.toLocaleString("es-ES", { style: "currency", currency: cur, maximumFractionDigits: 2 });

import "server-only";
import { randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import { DomainError } from "@/lib/enrollments";
import { fetchAll } from "@/lib/db";
import { APP_URL, APP_CURRENCY, MATRICULA_FEE, PAYMENT_PROVIDER, money } from "@/lib/config";
import { convenioDe, adoptarInstitucionPorCorreo } from "@/lib/agreements";
import { hayEnlacePago } from "@/lib/payment-link";

/**
 * Ficha de inscripción pública (2026-09-24). El bot genera un enlace con
 * token; el prospecto completa sus datos y, si hay matrícula configurada
 * (MATRICULA_FEE > 0), la paga en la pasarela (PAYMENT_URL); el equipo
 * confirma el pago y formaliza en Admisión. Sin matrícula configurada la
 * ficha termina al completarse y el equipo decide el siguiente paso.
 * La autenticación de la página pública ES el token (aleatorio, caduca a
 * los 14 días): sin token válido no se lee ni se escribe nada.
 */

/**
 * Texto que el bot y la ficha usan para explicar el pago de la matrícula.
 * Se construye desde la configuración: sin matrícula, no promete pago.
 */
export function textoPagoMatricula(): string {
  if (MATRICULA_FEE <= 0) return "El equipo de admisiones le indicará los siguientes pasos al recibir la ficha.";
  const via = hayEnlacePago() ? ` a través de ${PAYMENT_PROVIDER}` : "";
  return `Al enviarla verá cómo abonar la matrícula (${money(MATRICULA_FEE)})${via}.`;
}

/**
 * Programas que se ofrecen en la ficha pública: salen del plan de estudios
 * (Módulo 1), nunca de una lista escrita a mano. Se añade siempre una
 * opción libre para prospectos indecisos.
 */
export async function programasComerciales(): Promise<string[]> {
  const rows = await fetchAll<{ name: string }>(
    db().from("academic_programs").select("name").order("name"),
  ).catch(() => [] as { name: string }[]);
  const nombres = [...new Set(rows.map((r) => r.name.trim()).filter(Boolean))];
  return [...nombres, "Otro programa / aún no lo sé"];
}

export type EnrollmentRequest = {
  id: string; token: string; bot_key: string | null; lead_id: string | null; phone: string;
  status: "enviada" | "completada" | "pagada" | "formalizada" | "anulada";
  full_name: string | null; document_type: string | null; document_number: string | null;
  email: string | null; birth_date: string | null; city: string | null; country: string | null;
  program_name: string | null; notes: string | null;
  payment_reference: string | null; paid_confirmed_at: string | null; paid_confirmed_by: string | null;
  /** Cobro por código (SQL 016): el estudiante pone payment_code como referencia en Flywire. */
  payment_code: string | null; amount_due: number | null; amount_paid: number; currency: string | null;
  institution: string | null; installments: number; installment_amount: number | null;
  /** SQL 017: estudiante y matrícula creados al formalizar. */
  student_id: string | null; enrollment_id: string | null;
  completed_at: string | null; expires_at: string; created_at: string; updated_at: string;
};

export const ENROLL_COLS =
  "id, token, bot_key, lead_id, phone, status, full_name, document_type, document_number, email, birth_date, city, country, program_name, notes, payment_reference, paid_confirmed_at, paid_confirmed_by, payment_code, amount_due, amount_paid, currency, institution, installments, installment_amount, student_id, enrollment_id, completed_at, expires_at, created_at, updated_at";

/** Código de pago legible y sin caracteres ambiguos (sin 0/O, 1/I). Se comprueba la unicidad al insertar. */
export const PATRON_CODIGO = /MOK-[A-Z2-9]{6}/g;
function generarCodigoPago(): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(6);
  return "MOK-" + Array.from(bytes, (b) => abc[b % abc.length]).join("");
}

/**
 * Explicación del pago de una ficha concreta, para el bot y para la ficha:
 * importe total, pago único o cuotas, código y pasarela. Un dato, una función.
 */
export function textoPagoFicha(r: Pick<EnrollmentRequest, "amount_due" | "amount_paid" | "currency" | "installments" | "installment_amount" | "payment_code" | "full_name" | "email" | "phone">): string {
  if (!r.amount_due || r.amount_due <= 0) return "El equipo de admisiones le indicará los siguientes pasos al recibir la ficha.";
  const cur = r.currency ?? APP_CURRENCY;
  const total = money(r.amount_due, cur);
  const conCuotas = r.installments > 1 && !!r.installment_amount;
  const plan = conCuotas
    ? `${total} en total: puede pagarlo de una vez o en ${r.installments} cuotas de ${money(r.installment_amount!, cur)}`
    : `${total} en un único pago`;
  // Enlaces CORTOS del ERP (/pay/<código>) que redirigen a Flywire: el bot copia
  // una URL corta sin tocarla; la larga la construye el servidor (2026-12-28, caso real: el bot recortó parámetros).
  let via = ` en ${PAYMENT_PROVIDER}`;
  if (hayEnlacePago() && r.payment_code) {
    const corto = `${appUrl()}/pay/${r.payment_code}`;
    via += conCuotas
      ? `. Enlace para pagar el total: ${corto} · Enlace para pagar solo la primera cuota: ${corto}?plan=cuota`
      : `: ${corto}`;
  }
  const pagado = r.amount_paid > 0 ? ` Ya consta pagado ${money(r.amount_paid, cur)}.` : "";
  return `Importe: ${plan}. Se paga${via}. COPIA LOS ENLACES EXACTAMENTE, sin acortarlos ni cambiarlos. El enlace ya lleva el código de pago ${r.payment_code} como referencia (si paga por otra vía, debe indicar ese código); con él el equipo identifica el cobro y confirma la inscripción.${pagado}`;
}

const db = () => supabaseAdmin();
const appUrl = () => APP_URL;

/** Crea (o reutiliza si hay una viva) la ficha de un teléfono y devuelve su URL. */
/**
 * Importe de una ficha (2026-12-28). Un dato, una función: el del convenio de
 * la institución si tiene precio; si no, la tarifa general (MATRICULA_FEE).
 */
export async function importeParaInstitucion(institucion: string | null | undefined) {
  const convenio = await convenioDe(institucion);
  return convenio?.price != null && convenio.price > 0
    ? { amount_due: convenio.price, currency: convenio.currency, installments: convenio.installments, installment_amount: convenio.installment_amount, institution: convenio.institution }
    : { amount_due: MATRICULA_FEE > 0 ? MATRICULA_FEE : null, currency: APP_CURRENCY, installments: 1, installment_amount: null, institution: institucion ?? null };
}

/**
 * Edición desde la bandeja (2026-12-29, caso real: una alumna de Neumann
 * eligió «Otro programa / aún no lo sé» y su ficha quedó sin programa, y
 * otra no fue reconocida como Neumann y quedó sin importe). El equipo fija
 * el programa y/o el convenio; el importe se recalcula solo si la ficha no
 * tiene ningún cobro, y la institución se copia al lead.
 */
export async function editarFicha(id: string, cambios: { program_name?: string | null; institution?: string | null }, actor: string): Promise<EnrollmentRequest> {
  const { data: r } = await db().from("enrollment_requests").select(ENROLL_COLS).eq("id", id).maybeSingle();
  if (!r) throw new DomainError("Ficha no encontrada", 404);
  if (["formalizada", "anulada"].includes(r.status)) throw new DomainError(`La ficha está ${r.status}: ya no se edita`, 409);
  const patch: Record<string, unknown> = {};
  if (cambios.program_name !== undefined) {
    const nombre = (cambios.program_name ?? "").trim();
    if (nombre && !(await programasComerciales()).includes(nombre)) throw new DomainError("Programa desconocido", 400);
    patch.program_name = nombre || null;
  }
  if (cambios.institution !== undefined) {
    const inst = (cambios.institution ?? "").trim() || null;
    if (inst) {
      const { data: c } = await db().from("agreements").select("institution").eq("institution", inst).maybeSingle();
      if (!c) throw new DomainError("Institución sin convenio registrado", 400);
    }
    if (r.amount_paid > 0) throw new DomainError("La ficha ya tiene cobros: el importe no se recalcula. Cambia el convenio antes del primer pago o ajusta las cuotas en el estado de cuenta", 409);
    Object.assign(patch, await importeParaInstitucion(inst), { institution: inst });
    if (r.lead_id) await db().from("sales_leads").update({ institution: inst }).eq("id", r.lead_id);
  }
  if (Object.keys(patch).length === 0) return r as EnrollmentRequest;
  patch.notes = r.notes ? `${r.notes} · editada por ${actor}` : `editada por ${actor}`;
  const { data, error } = await db().from("enrollment_requests").update(patch).eq("id", id).select(ENROLL_COLS).single();
  if (error) throw new DomainError(error.message, 500);
  return data as EnrollmentRequest;
}

export async function crearFicha(botKey: string, phone: string): Promise<{ url: string; nueva: boolean }> {
  const { data: lead } = await db().from("sales_leads").select("id, institution, name, email").eq("bot_key", botKey).eq("phone", phone).maybeSingle();
  const institucion = lead?.institution ?? (await adoptarInstitucionPorCorreo(botKey, phone, lead?.email));

  const importe = await importeParaInstitucion(institucion);

  const { data: viva } = await db().from("enrollment_requests")
    .select("token, status, expires_at, amount_paid, amount_due, full_name, email").eq("phone", phone)
    .in("status", ["enviada", "completada"])
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (viva) {
    // Ficha viva sin ningún pago: se le aplica el importe vigente (el convenio pudo cargarse después de crearla).
    // Mientras el estudiante no haya rellenado la ficha («enviada»), manda lo último que le dijo al bot;
    // una vez completada, lo que escribió en la ficha (2026-12-28, caso real: nombre viejo en el enlace de pago).
    if (!viva.amount_paid || viva.amount_paid === 0) {
      const sinRellenar = viva.status === "enviada";
      await db().from("enrollment_requests").update({
        ...importe,
        full_name: sinRellenar ? (lead?.name ?? viva.full_name ?? null) : (viva.full_name ?? lead?.name ?? null),
        email: sinRellenar ? (lead?.email ?? viva.email ?? null) : (viva.email ?? lead?.email ?? null),
      }).eq("token", viva.token);
    }
    return { url: `${appUrl()}/enroll/${viva.token}`, nueva: false };
  }

  const token = randomBytes(16).toString("hex");

  // El código es único por índice; ante la colisión (improbable) se reintenta.
  for (let intento = 0; intento < 5; intento++) {
    const payment_code = generarCodigoPago();
    // Nombre y correo del lead se copian al nacer (el estudiante los corrige en la ficha): así el enlace de pago ya va prellenado.
    const { error } = await db().from("enrollment_requests").insert({ token, bot_key: botKey, lead_id: lead?.id ?? null, phone, payment_code, full_name: lead?.name ?? null, email: lead?.email ?? null, ...importe });
    if (!error) break;
    if (error.code !== "23505" || intento === 4) throw new DomainError(`enrollment_requests: ${error.message}`, 500);
  }
  if (lead) await db().from("sales_leads").update({ stage: "interesado", qualified: true }).eq("id", lead.id).not("stage", "in", "(inscrito,descartado)");
  return { url: `${appUrl()}/enroll/${token}`, nueva: true };
}

/** Ficha viva (no anulada ni caducada) más reciente de un teléfono; la usa el bot para explicar el pago. */
export async function fichaViva(phone: string): Promise<EnrollmentRequest | null> {
  const { data } = await db().from("enrollment_requests").select(ENROLL_COLS).eq("phone", phone)
    .neq("status", "anulada").gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return (data as EnrollmentRequest) ?? null;
}

export async function fichaPorToken(token: string): Promise<EnrollmentRequest | null> {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;
  const { data } = await db().from("enrollment_requests").select(ENROLL_COLS).eq("token", token).maybeSingle();
  return (data as EnrollmentRequest) ?? null;
}

/** Datos del lead para prellenar el formulario (solo campos no sensibles). */
export async function prellenadoDeFicha(r: EnrollmentRequest): Promise<Record<string, string>> {
  if (!r.lead_id) return {};
  const { data: lead } = await db().from("sales_leads").select("name, email, specialty_interest").eq("id", r.lead_id).maybeSingle();
  return {
    full_name: r.full_name ?? lead?.name ?? "",
    email: r.email ?? lead?.email ?? "",
    program_name: r.program_name ?? ((await programasComerciales()).includes(lead?.specialty_interest ?? "") ? lead!.specialty_interest! : ""),
  };
}

/** El prospecto completa la ficha (vía token). Lista blanca + validación. */
export async function completarFicha(token: string, datos: Record<string, unknown>): Promise<EnrollmentRequest> {
  const r = await fichaPorToken(token);
  if (!r) throw new DomainError("Ficha no encontrada", 404);
  if (new Date(r.expires_at) < new Date()) throw new DomainError("El enlace ha caducado; pide uno nuevo por WhatsApp", 410);
  if (!["enviada", "completada"].includes(r.status)) throw new DomainError("Esta inscripción ya está en trámite con admisiones", 409);

  const s = (k: string, max = 150) => String(datos[k] ?? "").trim().slice(0, max);
  const full_name = s("full_name");
  const document_number = s("document_number", 40).toUpperCase();
  const email = s("email").toLowerCase();
  const document_type = s("document_type", 10);
  const program_name = s("program_name", 120);
  if (full_name.length < 5) throw new DomainError("Indica tu nombre completo", 400);
  if (!["DNI", "NIE", "PASAPORTE", "OTRO"].includes(document_type)) throw new DomainError("Tipo de documento inválido", 400);
  if (document_number.length < 5) throw new DomainError("Indica tu número de documento", 400);
  if (!/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(email)) throw new DomainError("Correo inválido", 400);
  if (!(await programasComerciales()).includes(program_name)) throw new DomainError("Elige un programa de la lista", 400);
  const birth = s("birth_date", 10);
  if (birth && !/^\d{4}-\d{2}-\d{2}$/.test(birth)) throw new DomainError("Fecha de nacimiento inválida", 400);

  const { data, error } = await db().from("enrollment_requests").update({
    full_name, document_type, document_number, email, program_name,
    birth_date: birth || null, city: s("city") || null, country: s("country", 60) || null,
    notes: s("notes", 500) || null,
    status: "completada", completed_at: r.completed_at ?? new Date().toISOString(),
  }).eq("id", r.id).select(ENROLL_COLS).single();
  if (error) throw new DomainError(error.message, 500);

  if (r.lead_id) {
    await db().from("sales_leads").update({ name: full_name, email, program_interest: program_name }).eq("id", r.lead_id);
  }
  // Si ya había cobros esperando (pagó antes de rellenar), ahora se formaliza y se aplican.
  const { sincronizarPlanDeFicha } = await import("@/lib/plan-ficha");
  await sincronizarPlanDeFicha(r.id, "ficha pública").catch((e) => console.warn(`[ficha] sincronizar plan: ${(e as Error).message}`));
  return data as EnrollmentRequest;
}

/** El prospecto declara su referencia de pago (vía token). */
export async function declararPago(token: string, referencia: string): Promise<EnrollmentRequest> {
  const r = await fichaPorToken(token);
  if (!r) throw new DomainError("Ficha no encontrada", 404);
  if (r.status !== "completada") throw new DomainError("Completa primero la ficha", 409);
  const ref = referencia.trim().slice(0, 100);
  if (ref.length < 4) throw new DomainError("Indica la referencia del pago", 400);
  const { data, error } = await db().from("enrollment_requests").update({ payment_reference: ref }).eq("id", r.id).select(ENROLL_COLS).single();
  if (error) throw new DomainError(error.message, 500);
  return data as EnrollmentRequest;
}

/** El equipo confirma el pago (verificado en el panel de la pasarela) o anula. */
export async function decidirFicha(id: string, accion: "confirmar_pago" | "formalizar" | "anular", actor: string): Promise<EnrollmentRequest> {
  const { data: r } = await db().from("enrollment_requests").select(ENROLL_COLS).eq("id", id).maybeSingle();
  if (!r) throw new DomainError("Ficha no encontrada", 404);
  const patch: Record<string, unknown> = {};
  if (accion === "confirmar_pago") {
    // 2026-12-28: también desde «enviada»: el dinero puede llegar antes de que el estudiante termine la ficha.
    if (!["completada", "enviada"].includes(r.status)) throw new DomainError(`Solo se confirma el pago de una ficha pendiente (está ${r.status})`, 409);
    patch.status = "pagada";
    patch.paid_confirmed_at = new Date().toISOString();
    patch.paid_confirmed_by = actor;
  } else if (accion === "formalizar") {
    // 2026-12-28: formalizar = estudiante + matrícula + plan de cuotas + cobros aplicados (src/lib/plan-ficha.ts).
    const { formalizarFicha } = await import("@/lib/plan-ficha");
    return (await formalizarFicha(id, actor)).ficha;
  } else {
    if (["formalizada"].includes(r.status)) throw new DomainError("No se anula una ficha ya formalizada", 409);
    patch.status = "anulada";
  }
  const { data, error } = await db().from("enrollment_requests").update(patch).eq("id", id).select(ENROLL_COLS).single();
  if (error) throw new DomainError(error.message, 500);
  if (accion === "confirmar_pago" && r.lead_id) {
    await db().from("sales_leads").update({ stage: "inscrito" }).eq("id", r.lead_id);
  }
  return data as EnrollmentRequest;
}

/* ─────────────────────────────────────────────────────────────────────
 * IMPORTACIÓN DE COBROS (Flywire, 2026-12-28)
 * El export de Flywire cambia de columnas según la cuenta; no se confía en
 * nombres exactos: el código MOK-XXXXXX se busca en TODAS las celdas de la
 * fila, y el importe, la moneda, el id, la fecha y el pagador se detectan
 * por palabras clave de la cabecera. Ensayo primero (dry), luego aplicar.
 * Idempotente por (provider, provider_ref). Un auditor reporta lo que no
 * casa; no inventa coincidencias.
 * ──────────────────────────────────────────────────────────────────── */

export type FilaCobro = Record<string, string>;
export type ResultadoFila = {
  fila: number; codigo: string | null; ref: string | null; importe: number | null; moneda: string | null;
  resultado: "casa" | "ya_registrado" | "sin_codigo" | "codigo_desconocido" | "importe_invalido" | "moneda_distinta" | "no_pagado";
  ficha?: { id: string; nombre: string | null; phone: string; amount_due: number | null; amount_paid: number; status: string; enrollment_id: string | null };
  detalle?: string;
};
export type ResultadoImportacion = {
  dry: boolean; filas: number; casan: number; registrados: number; fichasPagadas: number; fichasParciales: number;
  detalle: ResultadoFila[];
};

const col = (fila: FilaCobro, ...claves: string[]): string | null => {
  const norm = (h: string) => h.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
  const entradas = Object.entries(fila).map(([k, v]) => [norm(k), v] as const);
  for (const c of claves) { const hit = entradas.find(([k]) => k === c) ?? entradas.find(([k]) => k.includes(c)); if (hit && String(hit[1]).trim()) return String(hit[1]).trim(); }
  return null;
};

/** "1,234.56" → 1234.56 · "99,90" → 99.9 · "US$ 99.90" → 99.9 */
export function parseImporte(v: string | null): number | null {
  if (!v) return null;
  let t = v.replace(/[^0-9.,-]/g, "");
  if (!t) return null;
  const coma = t.lastIndexOf(","), punto = t.lastIndexOf(".");
  if (coma >= 0 && punto >= 0) t = coma > punto ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (coma >= 0) t = (t.length - coma - 1 <= 2) ? t.replace(",", ".") : t.replace(/,/g, "");
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

const ESTADOS_PAGADOS = ["delivered", "guaranteed", "processed", "paid", "completed", "complete", "settled", "entregado", "pagado", "completado", "procesado", "garantizado"];
const ESTADOS_NO = ["cancel", "fail", "reject", "refund", "initiated", "pending", "anulad", "rechaz", "devuel", "pendiente", "iniciad"];

export async function importarCobros(filas: FilaCobro[], actor: string, dry: boolean): Promise<ResultadoImportacion> {
  const out: ResultadoImportacion = { dry, filas: filas.length, casan: 0, registrados: 0, fichasPagadas: 0, fichasParciales: 0, detalle: [] };
  const tocadas = new Map<string, EnrollmentRequest>();

  for (const [i, fila] of filas.entries()) {
    const r: ResultadoFila = { fila: i + 1, codigo: null, ref: null, importe: null, moneda: null, resultado: "sin_codigo" };
    out.detalle.push(r);
    const celdas = Object.values(fila).join(" ").toUpperCase();
    const codigos = [...new Set(celdas.match(PATRON_CODIGO) ?? [])];
    if (codigos.length === 0) continue;
    r.codigo = codigos[0];
    if (codigos.length > 1) r.detalle = `La fila trae ${codigos.length} códigos; se usa el primero`;

    const estado = (col(fila, "status", "estado") ?? "").toLowerCase();
    if (estado && !ESTADOS_PAGADOS.some((e) => estado.includes(e)) && ESTADOS_NO.some((e) => estado.includes(e))) { r.resultado = "no_pagado"; r.detalle = `Estado «${estado}»`; continue; }

    r.importe = parseImporte(col(fila, "amount", "importe", "monto", "total", "paid"));
    r.moneda = (col(fila, "currency", "moneda", "divisa") ?? "").toUpperCase().slice(0, 3) || null;
    r.ref = col(fila, "paymentid", "payment_id", "reference", "referencia", "transactionid", "transaction", "id") ?? null;
    if (r.importe == null || r.importe <= 0) { r.resultado = "importe_invalido"; continue; }

    const { data: ficha } = await db().from("enrollment_requests").select(ENROLL_COLS).eq("payment_code", r.codigo).maybeSingle();
    if (!ficha) { r.resultado = "codigo_desconocido"; continue; }
    const f = tocadas.get(ficha.id) ?? (ficha as EnrollmentRequest);
    r.ficha = { id: f.id, nombre: f.full_name, phone: f.phone, amount_due: f.amount_due, amount_paid: f.amount_paid, status: f.status, enrollment_id: f.enrollment_id };
    const monedaFicha = (f.currency ?? APP_CURRENCY).toUpperCase();
    if (r.moneda && r.moneda !== monedaFicha) { r.resultado = "moneda_distinta"; r.detalle = `Cobro en ${r.moneda}, ficha en ${monedaFicha}`; continue; }

    // Sin id de pago en el export: huella estable de la fila (código + importe + fecha + pagador).
    const fecha = col(fila, "date", "fecha", "paidat", "deliveredat") ?? "";
    const pagador = col(fila, "payer", "pagador", "name", "nombre", "student") ?? null;
    const provider_ref = r.ref ?? `row:${r.codigo}:${r.importe}:${fecha}:${(pagador ?? "").slice(0, 40)}`;
    const { data: existe } = await db().from("payments").select("id").eq("provider", "flywire").eq("provider_ref", provider_ref).maybeSingle();
    if (existe) { r.resultado = "ya_registrado"; continue; }

    r.resultado = "casa"; out.casan++;
    const nuevoPagado = Math.round(((f.amount_paid ?? 0) + r.importe) * 100) / 100;
    const cubre = f.amount_due != null && nuevoPagado >= f.amount_due - 0.01;
    r.detalle = cubre ? `Cubre el importe (${nuevoPagado}/${f.amount_due})` : f.amount_due != null ? `Pago parcial (${nuevoPagado}/${f.amount_due})` : "Ficha sin importe debido: se registra el cobro";
    if (dry) { tocadas.set(f.id, { ...f, amount_paid: nuevoPagado }); if (cubre) out.fichasPagadas++; else out.fichasParciales++; continue; }

    const paid_at = fecha ? (Number.isNaN(Date.parse(fecha)) ? null : new Date(fecha).toISOString()) : null;
    const { error: e1 } = await db().from("payments").insert({
      enrollment_id: f.id, provider: "flywire", provider_ref, payment_code: r.codigo, amount: r.importe, currency: monedaFicha,
      paid_at, payer_name: pagador, raw: fila, imported_by: actor,
    });
    if (e1) { r.resultado = "ya_registrado"; r.detalle = e1.message; out.casan--; continue; }
    out.registrados++;
    const patch: Record<string, unknown> = { amount_paid: nuevoPagado };
    if (cubre && !["pagada", "formalizada", "anulada"].includes(f.status)) {
      patch.status = "pagada"; patch.paid_confirmed_at = new Date().toISOString(); patch.paid_confirmed_by = `${actor} (importación Flywire)`;
      if (!f.payment_reference && r.ref) patch.payment_reference = r.ref;
    }
    await db().from("enrollment_requests").update(patch).eq("id", f.id);
    if (cubre) { out.fichasPagadas++; if (f.lead_id) await db().from("sales_leads").update({ stage: "inscrito" }).eq("id", f.lead_id); }
    else out.fichasParciales++;
    tocadas.set(f.id, { ...f, amount_paid: nuevoPagado, status: cubre ? "pagada" : f.status });
    // Plan de pagos (2026-12-28): el cobro se aplica a la cuota del estudiante; si la ficha está completa y aún no es matrícula, se formaliza.
    try {
      const { sincronizarPlanDeFicha } = await import("@/lib/plan-ficha");
      r.detalle = `${r.detalle ?? ""} · ${await sincronizarPlanDeFicha(f.id, actor)}`;
    } catch (e) { r.detalle = `${r.detalle ?? ""} · plan: ${(e as Error).message}`; }
  }
  return out;
}

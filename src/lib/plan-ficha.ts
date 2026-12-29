import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { DomainError, crearMatricula, getEnrollment, type Enrollment } from "@/lib/enrollments";
import { identificarEstudiante, type Student } from "@/lib/students";
import { cargosDeMatricula, pagosDeCargos, pagadoPorCargo, registrarPago, type Charge } from "@/lib/billing";
import { isoDate } from "@/lib/rates";
import { APP_CURRENCY } from "@/lib/config";
import { ENROLL_COLS, type EnrollmentRequest } from "@/lib/enroll";
import { asegurarConvocatoriasMensuales } from "@/lib/convocatorias-auto";

/**
 * PLAN DE PAGOS DESDE LA FICHA (2026-12-28).
 *
 * Decisión del usuario: no un aviso puntual de "segunda cuota", sino el mismo
 * modelo de Blackwell: cada estudiante tiene un plan de cuotas con vencimiento
 * (account_charges) y los pagos van contra cuotas (account_payments). Hoy el
 * plan de Neumann son 2 cuotas; mañana habrá planes de 3 o 4 y un sistema de
 * cobranza que avise antes de cada vencimiento, todo sobre estas tablas.
 *
 * Flujo: ficha completada (+ pago) → formalizarFicha():
 *   1. estudiante (se reutiliza por documento o correo; si no existe, se crea),
 *   2. matrícula en el programa de la ficha y la convocatoria abierta,
 *   3. plan: importe de la ficha (convenio o tarifa general) repartido en n
 *      cuotas cada `installment_months`; la 1ª vence hoy y es el concepto
 *      inicial (su pago activa la matrícula),
 *   4. los cobros de Flywire ya importados se aplican a las cuotas (FIFO).
 * Idempotente: repetirlo no duplica estudiante, matrícula, plan ni pagos.
 */

const db = () => supabaseAdmin();
const r2 = (n: number) => Math.round(n * 100) / 100;

function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate();
  base.setUTCDate(Math.min(d, last));
  return base.toISOString().slice(0, 10);
}

/** Prefijo de país de un E.164 (sin tabla completa: los de 1 dígito, los de 2 habituales y 3 para el resto). */
function partirTelefono(phone: string | null): { phone_code: string | null; phone_local: string | null } {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (!/^\d{8,15}$/.test(digits) || !/^\+/.test(phone ?? "")) return { phone_code: null, phone_local: null };
  const dos = new Set(["20","27","30","31","32","33","34","36","39","40","41","43","44","45","46","47","48","49","51","52","53","54","55","56","57","58","60","61","62","63","64","65","66","81","82","84","86","90","91","92","93","94","95","98"]);
  const len = ["1", "7"].includes(digits[0]) ? 1 : dos.has(digits.slice(0, 2)) ? 2 : 3;
  return { phone_code: `+${digits.slice(0, len)}`, phone_local: digits.slice(len) };
}

const PAIS: Record<string, string> = {
  peru: "PER", "perú": "PER", espana: "ESP", "españa": "ESP", mexico: "MEX", "méxico": "MEX", colombia: "COL", chile: "CHL", argentina: "ARG",
  ecuador: "ECU", bolivia: "BOL", venezuela: "VEN", uruguay: "URY", paraguay: "PRY", "estados unidos": "USA", usa: "USA", "costa rica": "CRI",
  panama: "PAN", "panamá": "PAN", guatemala: "GTM", honduras: "HND", "el salvador": "SLV", nicaragua: "NIC", "república dominicana": "DOM", "republica dominicana": "DOM", cuba: "CUB",
};
const PAIS_POR_PREFIJO: Record<string, string> = { "+51": "PER", "+34": "ESP", "+52": "MEX", "+57": "COL", "+56": "CHL", "+54": "ARG", "+593": "ECU", "+591": "BOL", "+58": "VEN", "+598": "URY", "+595": "PRY", "+1": "USA", "+506": "CRI", "+507": "PAN", "+502": "GTM", "+504": "HND", "+503": "SLV", "+505": "NIC" };
function pais(texto: string | null, phone_code: string | null): string | undefined {
  const t = (texto ?? "").trim();
  if (/^[A-Za-z]{3}$/.test(t)) return t.toUpperCase();
  const k = t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (PAIS[k]) return PAIS[k];
  if (phone_code && PAIS_POR_PREFIJO[phone_code]) return PAIS_POR_PREFIJO[phone_code];
  return undefined; // deja el valor por defecto de la tabla
}

/** Estudiante de la ficha: por documento, luego por correo; si no existe, se crea con los datos de la ficha. */
async function estudianteDeFicha(f: EnrollmentRequest, actor: string): Promise<Student> {
  if (f.document_number) { const s = await identificarEstudiante({ document: f.document_number }); if (s[0]) return s[0]; }
  if (f.email) { const s = await identificarEstudiante({ email: f.email }); if (s[0]) return s[0]; }
  if (!f.full_name || !f.document_number || !f.email) throw new DomainError("La ficha no tiene nombre, documento y correo: el estudiante debe completarla antes de formalizar", 409);
  const partes = f.full_name.trim().split(/\s+/);
  const first_name = partes.length >= 3 ? partes.slice(0, partes.length - 2).join(" ") : partes[0];
  const last_name = partes.length >= 3 ? partes[partes.length - 2] : (partes[1] ?? "-");
  const second_last_name = partes.length >= 3 ? partes[partes.length - 1] : null;
  const tel = partirTelefono(f.phone);
  const fila: Record<string, unknown> = {
    first_name, last_name, second_last_name,
    document_type: ["DNI", "NIE", "PASAPORTE", "OTRO"].includes(f.document_type ?? "") ? f.document_type : "OTRO",
    document_number: f.document_number, email: f.email, ...tel,
    date_of_birth: f.birth_date, city: f.city, notes: `Alta desde la ficha de inscripción ${f.payment_code ?? ""}${f.institution ? ` · ${f.institution}` : ""}`.trim(),
    updated_by: actor,
  };
  const p = pais(f.country, tel.phone_code);
  if (p) fila.country = p;
  const { data, error } = await db().from("academic_students").insert(fila).select("*").single();
  if (error) throw new DomainError(`No se pudo crear el estudiante: ${error.message}`, 500);
  return data as Student;
}

/** Convocatoria abierta para la categoría del programa: la que admite inscripción hoy; si no, la próxima; si no, la última activa. */
async function convocatoriaPara(categoryId: string): Promise<{ id: string; name: string }> {
  const leer = async () => (await db().from("convocatorias").select("id, name, registration_start_date, deadline_date, first_day")
    .eq("category_id", categoryId).eq("active", true).order("first_day")).data ?? [];
  const hoy = isoDate();
  const elegir = (lista: Awaited<ReturnType<typeof leer>>) => {
    const abierta = lista.find((c) => c.registration_start_date <= hoy && hoy <= c.deadline_date);
    const proxima = lista.find((c) => c.first_day >= hoy);
    return abierta ?? proxima ?? null;
  };
  let elegida = elegir(await leer());
  if (!elegida) {
    // Respaldo del cron: Madison abre un inicio el primer lunes de cada mes (convocatorias-auto.ts).
    await asegurarConvocatoriasMensuales().catch((e) => console.warn(`[plan-ficha] convocatorias: ${(e as Error).message}`));
    elegida = elegir(await leer());
  }
  if (!elegida) throw new DomainError("No hay ninguna convocatoria abierta ni próxima para la categoría del programa: revisa Admisión → Convocatorias", 409);
  return elegida;
}

/** Matrícula de la ficha: la existente del estudiante en ese programa, o una nueva. */
async function matriculaDeFicha(f: EnrollmentRequest, student: Student, actor: string): Promise<{ enrollment: Enrollment; avisos: string[] }> {
  if (f.enrollment_id) { const e = await getEnrollment(f.enrollment_id); if (e) return { enrollment: e, avisos: [] }; }
  const avisosPrograma: string[] = [];
  let prog: { id: string; name: string; category_id: string; active: boolean } | null = null;
  if (!f.program_name || /^otro programa/i.test(f.program_name)) {
    // Si solo hay un programa activo (Madison: el de inglés), «aún no lo sé» es ese programa.
    const { data: activos } = await db().from("academic_programs").select("id, name, category_id, active").eq("active", true).limit(2);
    if ((activos ?? []).length !== 1) throw new DomainError("La ficha no tiene un programa concreto: elígelo en la fila de la ficha antes de formalizar", 409);
    prog = activos![0];
    avisosPrograma.push(`Programa asignado automáticamente: ${prog.name} (único activo).`);
    await db().from("enrollment_requests").update({ program_name: prog.name }).eq("id", f.id);
  } else {
    prog = (await db().from("academic_programs").select("id, name, category_id, active").ilike("name", f.program_name).limit(1).maybeSingle()).data;
    if (!prog) throw new DomainError(`No existe el programa «${f.program_name}»`, 409);
  }
  const { data: dup } = await db().from("academic_student_enrollments").select("id").eq("student_id", student.id).eq("program_id", prog.id).maybeSingle();
  if (dup) { const e = await getEnrollment(dup.id); if (e) return { enrollment: e, avisos: [...avisosPrograma, "El estudiante ya tenía matrícula en este programa: se reutiliza."] }; }
  const conv = await convocatoriaPara(prog.category_id);
  const { enrollment, avisos } = await crearMatricula({ student_id: student.id, program_id: prog.id, convocatoria_id: conv.id, actor });
  return { enrollment, avisos: [...avisosPrograma, ...avisos.filter((a) => !/tarifa vigente|créditos/i.test(a))] }; // en Madison el precio viene de la ficha, no del tarifario
}

/** Meses entre cuotas del convenio de la ficha (1 si no hay convenio). */
async function mesesEntreCuotas(institution: string | null): Promise<number> {
  if (!institution) return 1;
  const { data } = await db().from("agreements").select("installment_months").eq("institution", institution).maybeSingle();
  return Number(data?.installment_months ?? 1) || 1;
}

/** Cuotas del plan desde el importe de la ficha. Idempotente: si la matrícula ya tiene plan, no crea nada. */
async function generarPlanDesdeFicha(f: EnrollmentRequest, enr: Enrollment, actor: string): Promise<{ creadas: number; avisos: string[] }> {
  const existentes = (await cargosDeMatricula(enr.id)).filter((c) => c.source === "ficha" || c.source === "plan");
  if (existentes.length > 0) return { creadas: 0, avisos: [] };
  if (!f.amount_due || f.amount_due <= 0) return { creadas: 0, avisos: ["La ficha no tiene importe: no se emiten cuotas (matrícula sin coste o pendiente de definir)."] };

  const n = Math.max(1, Number(f.installments) || 1);
  const cuota = n > 1 && f.installment_amount ? r2(Number(f.installment_amount)) : r2(f.amount_due / n);
  const meses = await mesesEntreCuotas(f.institution);
  const hoy = isoDate();
  const filas = [];
  let acumulado = 0;
  for (let i = 0; i < n; i++) {
    const amount = i === n - 1 ? r2(f.amount_due - acumulado) : cuota;
    acumulado = r2(acumulado + amount);
    filas.push({
      student_id: enr.student_id, enrollment_id: enr.id, convocatoria_id: enr.convocatoria_id,
      charge_type: i === 0 ? "MATRICULA" : "CUOTA",
      description: n === 1 ? "Inscripción (pago único)" : i === 0 ? `Inscripción · cuota 1/${n}` : `Cuota ${i + 1}/${n}`,
      amount, currency: (f.currency ?? APP_CURRENCY).toUpperCase().slice(0, 3),
      due_date: addMonths(hoy, i * meses), reference: f.payment_code, source: "ficha", is_initial: i === 0, installment_no: i + 1, created_by: actor,
    });
  }
  const { error } = await db().from("account_charges").insert(filas);
  if (error) throw new DomainError(`No se pudo crear el plan: ${error.message}`, 500);
  return { creadas: filas.length, avisos: [] };
}

/**
 * Cobros de Flywire ya importados (tabla payments) que aún no están aplicados
 * a una cuota → account_payments contra la cuota más antigua con saldo; si
 * un cobro supera el saldo de una cuota, el resto pasa a la siguiente. Lo que
 * no cabe en ninguna cuota queda sin aplicar y se informa (excedente).
 */
export async function aplicarCobrosPendientes(fichaId: string, actor: string): Promise<{ aplicados: number; avisos: string[] }> {
  const { data: f } = await db().from("enrollment_requests").select(ENROLL_COLS).eq("id", fichaId).maybeSingle();
  const ficha = f as EnrollmentRequest | null;
  if (!ficha?.enrollment_id) return { aplicados: 0, avisos: [] };
  const { data: pend } = await db().from("payments").select("id, provider_ref, amount, currency, paid_at, payer_name")
    .eq("enrollment_id", fichaId).is("account_payment_id", null).order("paid_at", { ascending: true, nullsFirst: false }).order("created_at");
  if (!pend?.length) return { aplicados: 0, avisos: [] };

  const avisos: string[] = [];
  let aplicados = 0;
  for (const p of pend) {
    const cargos: Charge[] = await cargosDeMatricula(ficha.enrollment_id);
    const pagado = pagadoPorCargo(await pagosDeCargos(cargos.map((c) => c.id)));
    const conSaldo = cargos.map((c) => ({ c, saldo: r2(Number(c.amount) - (pagado.get(c.id) ?? 0)) })).filter((x) => x.saldo > 0.005).sort((a, b) => a.c.due_date.localeCompare(b.c.due_date));
    let resto = r2(Number(p.amount));
    let primero: string | null = null;
    const partes: string[] = [];
    for (const { c, saldo } of conSaldo) {
      if (resto <= 0.005) break;
      const parte = Math.min(resto, saldo);
      const { payment } = await registrarPago({
        charge_id: c.id, amount: parte, paid_date: p.paid_at ? p.paid_at.slice(0, 10) : undefined, payment_type: "PASARELA",
        transaction_reference: p.provider_ref, note: `Flywire · ${ficha.payment_code ?? ""}${p.payer_name ? ` · ${p.payer_name}` : ""}`, actor,
      });
      primero ??= payment.id;
      partes.push(`${parte} → ${c.description ?? c.charge_type}`);
      resto = r2(resto - parte);
    }
    if (primero) {
      await db().from("payments").update({ account_payment_id: primero, applied_note: partes.join("; ") + (resto > 0.005 ? ` · excedente ${resto} sin aplicar` : "") }).eq("id", p.id);
      aplicados++;
    }
    if (resto > 0.005) avisos.push(`Cobro ${p.provider_ref}: ${resto} ${p.currency} exceden el plan y quedan sin aplicar.`);
  }
  return { aplicados, avisos };
}

export type ResultadoFormalizar = { ficha: EnrollmentRequest; student: Student; enrollment: Enrollment; cuotas: number; cobrosAplicados: number; avisos: string[] };

/** Formaliza la ficha: estudiante + matrícula + plan + cobros aplicados. Idempotente. */
export async function formalizarFicha(fichaId: string, actor: string): Promise<ResultadoFormalizar> {
  const { data } = await db().from("enrollment_requests").select(ENROLL_COLS).eq("id", fichaId).maybeSingle();
  const f = data as EnrollmentRequest | null;
  if (!f) throw new DomainError("Ficha no encontrada", 404);
  if (f.status === "anulada") throw new DomainError("La ficha está anulada", 409);
  if (f.status === "enviada") throw new DomainError("El estudiante aún no ha rellenado la ficha (nombre, documento y correo): se formaliza cuando la complete", 409);

  const avisos: string[] = [];
  const student = f.student_id ? ((await db().from("academic_students").select("*").eq("id", f.student_id).maybeSingle()).data as Student | null) ?? await estudianteDeFicha(f, actor) : await estudianteDeFicha(f, actor);
  const { enrollment, avisos: a1 } = await matriculaDeFicha(f, student, actor);
  avisos.push(...a1);
  await db().from("enrollment_requests").update({ student_id: student.id, enrollment_id: enrollment.id }).eq("id", f.id);
  const { creadas, avisos: a2 } = await generarPlanDesdeFicha(f, enrollment, actor);
  avisos.push(...a2);
  const { aplicados, avisos: a3 } = await aplicarCobrosPendientes(f.id, actor);
  avisos.push(...a3);

  const { data: fin, error } = await db().from("enrollment_requests").update({ status: "formalizada" }).eq("id", f.id).select(ENROLL_COLS).single();
  if (error) throw new DomainError(error.message, 500);
  if (f.lead_id) await db().from("sales_leads").update({ stage: "inscrito" }).eq("id", f.lead_id);
  return { ficha: fin as EnrollmentRequest, student, enrollment: await getEnrollment(enrollment.id) ?? enrollment, cuotas: creadas, cobrosAplicados: aplicados, avisos };
}

/**
 * Tras un cobro o al completar la ficha: si ya está formalizada, aplica los
 * cobros pendientes; si está completada (con datos) y tiene algún cobro,
 * la formaliza sola. Nunca formaliza una ficha sin rellenar.
 */
export async function sincronizarPlanDeFicha(fichaId: string, actor: string): Promise<string> {
  const { data } = await db().from("enrollment_requests").select("id, status, enrollment_id, amount_paid").eq("id", fichaId).maybeSingle();
  if (!data) return "ficha no encontrada";
  if (data.enrollment_id) { const r = await aplicarCobrosPendientes(fichaId, actor); return r.aplicados ? `${r.aplicados} cobro(s) aplicados a sus cuotas` : "sin cobros pendientes"; }
  if (["completada", "pagada"].includes(data.status) && Number(data.amount_paid) > 0) {
    const r = await formalizarFicha(fichaId, actor);
    return `formalizada: matrícula creada, ${r.cuotas} cuotas, ${r.cobrosAplicados} cobro(s) aplicados`;
  }
  return data.status === "enviada" ? "pago en espera: el estudiante aún no completó la ficha" : "sin cambios";
}

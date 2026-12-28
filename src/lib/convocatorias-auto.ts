import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isoDate } from "@/lib/rates";

/**
 * CONVOCATORIAS MENSUALES AUTOMÁTICAS (2026-12-28, decisión del usuario:
 * "las convocatorias debes crearlas tú para el primer lunes de cada mes").
 *
 * Madison OK abre un inicio cada mes, el primer lunes. Para cada categoría
 * con programas activos se garantiza que existan las convocatorias de los
 * próximos MESES_ADELANTE meses:
 *   - first_day:                primer lunes del mes;
 *   - registration_start_date:  el día siguiente al primer lunes del mes
 *                               anterior (las ventanas se encadenan sin hueco);
 *   - deadline_date:            el propio first_day (se puede inscribir hasta
 *                               el día del inicio);
 *   - term_year / term_block:   año y mes (UNIQUE por categoría: idempotente).
 * Las que ya existen no se tocan (fechas editadas a mano se respetan).
 * Corre en el cron mensual y, de respaldo, cuando una formalización no
 * encuentra convocatoria abierta.
 */
export const MESES_ADELANTE = 6;

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Primer lunes del mes (y, m 1..12) en ISO. */
export function primerLunes(y: number, m: number): string {
  const d = new Date(Date.UTC(y, m - 1, 1));
  const dow = d.getUTCDay(); // 0 domingo … 1 lunes
  d.setUTCDate(1 + ((8 - dow) % 7));
  return d.toISOString().slice(0, 10);
}

const diaSiguiente = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

export function convocatoriaDelMes(y: number, m: number) {
  const prevY = m === 1 ? y - 1 : y, prevM = m === 1 ? 12 : m - 1;
  const first_day = primerLunes(y, m);
  return {
    name: `Inicio ${MESES[m - 1]} ${y}`,
    term_year: y, term_block: m,
    registration_start_date: diaSiguiente(primerLunes(prevY, prevM)),
    deadline_date: first_day,
    first_day,
    end_date: null as string | null,
    active: true,
  };
}

export async function asegurarConvocatoriasMensuales(dry = false, meses = MESES_ADELANTE): Promise<{ creadas: { categoria: string; name: string; first_day: string }[]; existentes: number; categorias: number }> {
  const db = supabaseAdmin();
  const { data: cats } = await db.from("academic_programs_category").select("id, name, academic_programs!inner(id, active)").eq("academic_programs.active", true);
  const categorias = [...new Map((cats ?? []).map((c) => [c.id, c.name])).entries()];
  const hoy = isoDate();
  const [y0, m0] = hoy.split("-").map(Number);
  const creadas: { categoria: string; name: string; first_day: string }[] = [];
  let existentes = 0;
  for (const [categoryId, categoria] of categorias) {
    const { data: ya } = await db.from("convocatorias").select("term_year, term_block").eq("category_id", categoryId);
    const tiene = new Set((ya ?? []).map((c) => `${c.term_year}-${c.term_block}`));
    for (let i = 0; i <= meses; i++) {
      const y = y0 + Math.floor((m0 - 1 + i) / 12), m = ((m0 - 1 + i) % 12) + 1;
      if (tiene.has(`${y}-${m}`)) { existentes++; continue; }
      const c = convocatoriaDelMes(y, m);
      if (i === 0 && c.first_day < hoy) continue; // el inicio de este mes ya pasó: su ventana no sirve
      if (!dry) {
        const { error } = await db.from("convocatorias").insert({ ...c, category_id: categoryId });
        if (error && error.code !== "23505") throw new Error(`convocatorias: ${error.message}`);
        if (error) { existentes++; continue; }
      }
      creadas.push({ categoria, name: c.name, first_day: c.first_day });
    }
  }
  return { creadas, existentes, categorias: categorias.length };
}

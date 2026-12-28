import { NextResponse } from "next/server";
import { asegurarConvocatoriasMensuales } from "@/lib/convocatorias-auto";

/**
 * Convocatorias mensuales (vercel.json: el día 1 de cada mes). Idempotente:
 * crea solo las que faltan para los próximos meses. ?dry=1 lista sin crear.
 */
export async function GET(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const dry = new URL(req.url).searchParams.get("dry") === "1";
  try {
    const r = await asegurarConvocatoriasMensuales(dry);
    console.log(`[cron convocatorias] dry=${dry} creadas=${r.creadas.length} existentes=${r.existentes} categorías=${r.categorias}`);
    return NextResponse.json({ dry, ...r });
  } catch (e) {
    console.error("[cron convocatorias]", e);
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

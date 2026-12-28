"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload, FileSpreadsheet } from "lucide-react";
import { parseCsv } from "@/lib/csv";
import type { ResultadoImportacion, ResultadoFila } from "@/lib/enroll";

/**
 * Importación de cobros (2026-12-28). Se sube el export CSV de la pasarela
 * (Flywire) tal cual: el ERP busca el código MOK-XXXXXX en cada fila y detecta
 * importe, moneda, id, fecha y pagador por la cabecera. Primero ENSAYO (no
 * toca nada), luego APLICAR. Protocolo de escrituras masivas: ensayo con
 * conteos, decisión de la persona, aplicación, verificación en pantalla.
 */
const ETIQUETA: Record<ResultadoFila["resultado"], { label: string; cls: string }> = {
  casa: { label: "casa", cls: "bg-emerald-100 text-emerald-800" },
  ya_registrado: { label: "ya registrado", cls: "bg-slate-100 text-slate-600" },
  sin_codigo: { label: "sin código", cls: "bg-amber-100 text-amber-800" },
  codigo_desconocido: { label: "código desconocido", cls: "bg-red-100 text-red-800" },
  importe_invalido: { label: "importe inválido", cls: "bg-red-100 text-red-800" },
  moneda_distinta: { label: "moneda distinta", cls: "bg-red-100 text-red-800" },
  no_pagado: { label: "no pagado", cls: "bg-slate-100 text-slate-600" },
};

function Resumen({ r }: { r: ResultadoImportacion }) {
return (
  <div className="flex flex-wrap gap-2 text-xs">
    <span className="rounded bg-slate-100 px-2 py-1">{r.filas} filas</span>
    <span className="rounded bg-emerald-100 text-emerald-800 px-2 py-1">{r.dry ? r.casan : r.registrados} cobros {r.dry ? "casan" : "registrados"}</span>
    <span className="rounded bg-plum/10 text-plum-dark px-2 py-1">{r.fichasPagadas} fichas quedan pagadas</span>
    {r.fichasParciales > 0 && <span className="rounded bg-amber-100 text-amber-800 px-2 py-1">{r.fichasParciales} pagos parciales</span>}
    {(["sin_codigo", "codigo_desconocido", "ya_registrado", "no_pagado", "importe_invalido", "moneda_distinta"] as const).map((k) => {
      const n = r.detalle.filter((d) => d.resultado === k).length;
      return n > 0 ? <span key={k} className={`rounded px-2 py-1 ${ETIQUETA[k].cls}`}>{n} {ETIQUETA[k].label}</span> : null;
    })}
  </div>
);
}

export function ImportPayments(p: { proveedor: string }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [archivo, setArchivo] = useState<string | null>(null);
  const [ensayo, setEnsayo] = useState<ResultadoImportacion | null>(null);
  const [aplicado, setAplicado] = useState<ResultadoImportacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function leer(f: File) {
    setError(null); setEnsayo(null); setAplicado(null);
    const filas = parseCsv(await f.text());
    if (filas.length < 2) { setError("El archivo está vacío o solo tiene cabecera."); return; }
    const cab = filas[0];
    setRows(filas.slice(1).map((r) => Object.fromEntries(cab.map((h, i) => [h, r[i] ?? ""]))));
    setArchivo(f.name);
  }

  async function llamar(dry: boolean) {
    setError(null); setBusy(true);
    const res = await fetch("/api/enroll/manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "import_payments", rows, dry }) });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(json.error ?? `Error ${res.status}`); return; }
    if (dry) setEnsayo(json); else { setAplicado(json); setEnsayo(null); router.refresh(); }
  }


  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50">
        <Upload className="h-4 w-4" /> Importar cobros de {p.proveedor}
      </button>
    );
  }
  const res = aplicado ?? ensayo;
  return (
    <div className="fixed inset-0 z-20 bg-black/30 flex items-start justify-center pt-10 overflow-y-auto" onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="bg-white rounded-xl shadow-lg border border-slate-200 p-6 w-full max-w-4xl mb-10">
        <h2 className="text-lg font-semibold">Importar cobros de {p.proveedor}</h2>
        <p className="text-sm text-slate-500 mt-1 mb-4">
          Sube el export de cobros tal cual lo descarga {p.proveedor}. El ERP busca el código <span className="font-mono">MOK-XXXXXX</span> en cada fila (referencia, notas o cualquier columna)
          y detecta importe, moneda, identificador y fecha por la cabecera. Primero se ensaya; nada se guarda hasta pulsar «Aplicar».
        </p>
        {error && <div className="mb-3 rounded-md bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2">{error}</div>}

        <div className="flex items-center gap-3">
          <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) leer(f); e.target.value = ""; }} />
          <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50"><FileSpreadsheet className="h-4 w-4" /> Elegir archivo CSV</button>
          <span className="text-xs text-slate-500">{archivo ? `${archivo} · ${rows.length} filas` : "ningún archivo"}</span>
          <span className="flex-1" />
          <button onClick={() => llamar(true)} disabled={busy || rows.length === 0} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm disabled:opacity-50">{busy && !aplicado ? "Ensayando…" : "Ensayar"}</button>
          <button onClick={() => { if (ensayo && confirm(`Se registrarán ${ensayo.casan} cobros y ${ensayo.fichasPagadas} fichas pasarán a «pagada». ¿Aplicar?`)) llamar(false); }}
            disabled={busy || !ensayo || ensayo.casan === 0} className="rounded-md bg-brand text-white px-3 py-1.5 text-sm disabled:opacity-50">Aplicar</button>
        </div>

        {aplicado && <div className="mt-3 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm px-3 py-2">Importación aplicada. Verificación: {aplicado.registrados} cobros registrados, {aplicado.fichasPagadas} fichas pagadas, {aplicado.fichasParciales} parciales.</div>}
        {res && (
          <div className="mt-4 space-y-2">
            <Resumen r={res} />
            <div className="max-h-96 overflow-y-auto border border-slate-200 rounded-md">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-left text-slate-600 sticky top-0"><tr>
                  <th className="px-2 py-1.5">Fila</th><th className="px-2 py-1.5">Código</th><th className="px-2 py-1.5">Importe</th><th className="px-2 py-1.5">Id pago</th><th className="px-2 py-1.5">Ficha</th><th className="px-2 py-1.5">Resultado</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {res.detalle.map((d) => (
                    <tr key={d.fila} className={d.resultado === "sin_codigo" || d.resultado === "no_pagado" ? "opacity-60" : ""}>
                      <td className="px-2 py-1 text-slate-400">{d.fila}</td>
                      <td className="px-2 py-1 font-mono">{d.codigo ?? "—"}</td>
                      <td className="px-2 py-1">{d.importe != null ? `${d.importe} ${d.moneda ?? ""}` : "—"}</td>
                      <td className="px-2 py-1 font-mono text-slate-500">{d.ref ?? "—"}</td>
                      <td className="px-2 py-1">{d.ficha ? `${d.ficha.nombre ?? d.ficha.phone} · ${d.ficha.status}` : "—"}</td>
                      <td className="px-2 py-1"><span className={`rounded px-1.5 py-0.5 ${ETIQUETA[d.resultado].cls}`}>{ETIQUETA[d.resultado].label}</span>{d.detalle && <span className="ml-1 text-slate-500">{d.detalle}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <div className="mt-4 flex justify-end"><button onClick={() => setOpen(false)} className="text-sm text-slate-500 hover:underline">Cerrar</button></div>
      </div>
    </div>
  );
}

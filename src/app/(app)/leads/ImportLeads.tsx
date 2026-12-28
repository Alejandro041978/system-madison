"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload, FileSpreadsheet } from "lucide-react";
import { parseCsv, normalizarCabecera } from "@/lib/csv";

/**
 * Importación de listas de interesados: archivo CSV o pegado desde Excel.
 * Primera fila = cabeceras. Reconocidas: phone/telefono/whatsapp (obligatoria),
 * name/nombre, email/correo, profession/profesion, age/edad, employment/empleo,
 * specialty_interest/especialidad, language/idioma, source/origen, notes/notas,
 * program_interest/programa, institution/institucion.
 *
 * Convenios (2026-12-24): cada carga declara de qué institución viene la
 * lista y, si hace falta, la oferta pactada. Todos los contactos del lote
 * quedan enlazados a esa institución y el bot de ventas ofrece esa oferta.
 */
const MAPA: Record<string, string> = {
  phone: "phone", telefono: "phone", celular: "phone", movil: "phone", whatsapp: "phone", numero: "phone",
  name: "name", nombre: "name", nombres: "name", "nombre_completo": "name",
  email: "email", correo: "email", "correo_electronico": "email", mail: "email",
  profession: "profession", profesion: "profession", carrera: "profession",
  age: "age", edad: "age",
  employment: "employment", empleo: "employment", cargo: "employment", trabajo: "employment",
  specialty_interest: "specialty_interest", especialidad: "specialty_interest", interes: "specialty_interest",
  language: "language", idioma: "language",
  source: "source", origen: "source", fuente: "source",
  notes: "notes", notas: "notes", observaciones: "notes",
  program_interest: "program_interest", programa: "program_interest", curso: "program_interest",
  institution: "institution", institucion: "institution", universidad: "institution", empresa: "institution", convenio: "institution",
};

export type AgreementRow = { id: string; institution: string; offer: string; notes: string | null; active: boolean; price: number | string | null; installments: number; installment_amount: number | string | null; currency: string; installment_months: number };

export function ImportLeads(p: { convenios: AgreementRow[] }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [texto, setTexto] = useState("");
  const [archivo, setArchivo] = useState<string | null>(null);
  const [institucion, setInstitucion] = useState("");
  const [nueva, setNueva] = useState(false);
  const [oferta, setOferta] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const convenioSel = p.convenios.find((c) => c.institution === institucion) ?? null;

  function parsear(): { items: Record<string, string>[]; aviso?: string; sinTelefono: number } {
    const filas = parseCsv(texto);
    if (filas.length < 2) return { items: [], sinTelefono: 0 };
    const cabeceras = filas[0].map((h) => MAPA[normalizarCabecera(h)] ?? null);
    if (!cabeceras.includes("phone")) return { items: [], sinTelefono: 0, aviso: `Falta la columna de teléfono (telefono/whatsapp/phone). Cabeceras leídas: ${filas[0].join(", ")}` };
    let sinTelefono = 0;
    const items = filas.slice(1).map((celdas) => {
      const item: Record<string, string> = {};
      cabeceras.forEach((campo, i) => { if (campo && celdas[i]?.trim()) item[campo] = celdas[i].trim(); });
      return item;
    }).filter((x) => { if (!x.phone) sinTelefono++; return !!x.phone; });
    return { items, sinTelefono };
  }

  async function leerArchivo(f: File) {
    setTexto(await f.text());
    setArchivo(f.name);
    setError(null); setAviso(null);
  }

  async function importar() {
    setError(null); setAviso(null);
    const inst = institucion.replace(/\s+/g, " ").trim();
    if (!inst) { setError("Indica la institución de la que viene esta lista."); return; }
    const { items, aviso: pa, sinTelefono } = parsear();
    if (pa) { setError(pa); return; }
    if (items.length === 0) { setError("No se reconoció ninguna fila con teléfono"); return; }
    if (!confirm(`Se van a importar ${items.length} contactos de «${inst}»${sinTelefono ? ` (${sinTelefono} filas sin teléfono se omiten)` : ""}. ¿Continuar?`)) return;
    setBusy(true);

    // 1) Convenio: nuevo o con oferta cambiada → se guarda antes de importar.
    const ofertaTxt = oferta.trim();
    if (ofertaTxt && ofertaTxt !== (convenioSel?.offer ?? "")) {
      const r = await fetch("/api/leads/agreements", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ institution: inst, offer: ofertaTxt }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})); setBusy(false); setError(`No se guardó el convenio: ${j.error ?? r.status}`); return; }
    }

    // 2) Contactos, en lotes de 500 (el API admite 2.000; lotes cortos evitan el tiempo máximo de la función).
    let insertados = 0, actualizados = 0, totalErrores = 0; const errores: string[] = [];
    for (let i = 0; i < items.length; i += 500) {
      const res = await fetch("/api/leads/import", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: items.slice(i, i + 500), consent_confirmed: consent, institution: inst }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setBusy(false); setError(json.error ?? `Error ${res.status}`); return; }
      insertados += json.insertados ?? 0; actualizados += json.actualizados ?? 0; totalErrores += json.totalErrores ?? 0;
      errores.push(...(json.errores ?? []));
    }
    setBusy(false);
    setAviso(`«${inst}»: ${insertados} contactos nuevos, ${actualizados} actualizados${totalErrores ? ` · ${totalErrores} con error: ${errores.slice(0, 8).join(" · ")}` : ""}${!convenioSel && !ofertaTxt ? " · Sin oferta de convenio registrada: el bot aplicará la oferta general." : ""}`);
    setTexto(""); setArchivo(null);
    router.refresh();
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50">
        <Upload className="h-4 w-4" /> Importar lista
      </button>
    );
  }
  const inputCls = "rounded-md border border-slate-300 px-2 py-1.5 text-sm bg-white";
  return (
    <div className="fixed inset-0 z-20 bg-black/30 flex items-start justify-center pt-10 overflow-y-auto" onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="bg-white rounded-xl shadow-lg border border-slate-200 p-6 w-full max-w-3xl mb-10">
        <h2 className="text-lg font-semibold">Importar lista de interesados</h2>
        <p className="text-sm text-slate-500 mt-1 mb-4">
          Sube un CSV o pega el rango desde Excel, con cabeceras. Columnas reconocidas: <b>teléfono</b> (obligatoria, con código de país),
          nombre, correo, profesión, edad, empleo, especialidad, idioma, programa, origen, notas.
        </p>
        {error && <div className="mb-3 rounded-md bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2">{error}</div>}
        {aviso && <div className="mb-3 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm px-3 py-2">{aviso}</div>}

        <div className="grid grid-cols-2 gap-3 text-sm">
          <label className="block">
            <div className="text-slate-600 mb-1">Institución de la que viene la lista</div>
            {nueva || p.convenios.length === 0 ? (
              <input className={`${inputCls} w-full`} placeholder="Ej.: Universidad Nacional de Trujillo" value={institucion} onChange={(e) => setInstitucion(e.target.value)} />
            ) : (
              <select className={`${inputCls} w-full`} value={institucion} onChange={(e) => { if (e.target.value === "__nueva__") { setNueva(true); setInstitucion(""); setOferta(""); } else { setInstitucion(e.target.value); setOferta(p.convenios.find((c) => c.institution === e.target.value)?.offer ?? ""); } }}>
                <option value="">— Elegir —</option>
                {p.convenios.map((c) => <option key={c.id} value={c.institution}>{c.institution}{c.active ? "" : " (convenio inactivo)"}</option>)}
                <option value="__nueva__">+ Nueva institución…</option>
              </select>
            )}
            {nueva && p.convenios.length > 0 && <button type="button" onClick={() => { setNueva(false); setInstitucion(""); setOferta(""); }} className="text-xs text-slate-500 hover:underline mt-1">Elegir una existente</button>}
          </label>
          <label className="block">
            <div className="text-slate-600 mb-1">Oferta por convenio (lo que el bot ofrecerá a estos contactos)</div>
            <textarea rows={3} className={`${inputCls} w-full`} placeholder="Ej.: Mensualidad de US$30 en lugar de US$40 para estudiantes y egresados; matrícula sin costo; indicar el código UNT-2026 al inscribirse." value={oferta} onChange={(e) => setOferta(e.target.value)} />
            <div className="text-xs text-slate-400 mt-0.5">{convenioSel ? "Si la cambias, se actualiza el convenio para todos sus contactos." : "Vacía = el bot aplica la oferta general."}</div>
          </label>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) leerArchivo(f); e.target.value = ""; }} />
          <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50">
            <FileSpreadsheet className="h-4 w-4" /> Elegir archivo CSV
          </button>
          <span className="text-xs text-slate-500">{archivo ? `Archivo: ${archivo}` : "o pega el contenido abajo"}</span>
        </div>
        <textarea rows={8} className="mt-2 w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
          placeholder={"telefono\tnombre\tcorreo\tcarrera\n+51987654321\tMaría López\tmaria@example.com\tEnfermería"}
          value={texto} onChange={(e) => { setTexto(e.target.value); setArchivo(null); }} />
        {texto.trim() && (() => { const r = parsear(); return <div className="text-xs text-slate-500 mt-1">{r.aviso ?? `${r.items.length} contactos con teléfono detectados${r.sinTelefono ? `, ${r.sinTelefono} filas sin teléfono` : ""}.`}</div>; })()}

        <label className="mt-3 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
          <span>Confirmo que estos contactos dieron su <b>consentimiento</b> para recibir comunicaciones de Madison OK por WhatsApp (la institución lo recabó al entregar la lista). Enviar a listas frías infringe la política de Meta y puede bloquear el número.</span>
        </label>
        <div className="mt-4 flex gap-3 justify-end">
          <button onClick={() => setOpen(false)} className="text-sm text-slate-500 hover:underline">Cerrar</button>
          <button onClick={importar} disabled={busy || !consent || !texto.trim() || !institucion.trim()} className="rounded-md bg-brand text-white px-4 py-1.5 text-sm disabled:opacity-50">
            {busy ? "Importando…" : "Importar"}
          </button>
        </div>
      </div>
    </div>
  );
}

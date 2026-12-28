"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Handshake, Pencil } from "lucide-react";
import type { AgreementRow } from "./ImportLeads";

/** Convenios por institución: la oferta que el bot de ventas presenta a los contactos de cada lista (2026-12-24). */
export function AgreementsPanel(p: { convenios: AgreementRow[]; porInstitucion: Record<string, number>; canEdit: boolean }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [edit, setEdit] = useState<AgreementRow | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function guardar() {
    if (!edit) return;
    setError(null);
    const res = await fetch("/api/leads/agreements", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: edit.id, offer: edit.offer, notes: edit.notes, active: edit.active, price: edit.price, currency: edit.currency, installments: edit.installments, installment_amount: edit.installment_amount, installment_months: edit.installment_months }) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { setError(json.error ?? `Error ${res.status}`); return; }
    setEdit(null);
    router.refresh();
  }

  if (p.convenios.length === 0) return null;
  const input = "rounded-md border border-slate-300 px-2 py-1.5 text-sm bg-white w-full";
  return (
    <div className="mb-6 bg-white border border-slate-200 rounded-lg">
      <button onClick={() => setAbierto(!abierto)} className="w-full flex items-center justify-between px-4 py-2.5 text-sm">
        <span className="inline-flex items-center gap-2 font-medium"><Handshake className="h-4 w-4 text-plum" /> Convenios por institución <span className="text-xs text-slate-400 font-normal">({p.convenios.length})</span></span>
        <span className="text-xs text-slate-500">{abierto ? "Ocultar" : "Ver"}</span>
      </button>
      {abierto && (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {error && <li className="px-4 py-2 text-sm text-red-700 bg-red-50">{error}</li>}
          {p.convenios.map((c) => (
            <li key={c.id} className={`px-4 py-3 text-sm ${c.active ? "" : "opacity-60"}`}>
              {edit?.id === c.id ? (
                <div className="space-y-2">
                  <div className="font-medium">{c.institution}</div>
                  <textarea rows={3} className={input} value={edit.offer} onChange={(e) => setEdit({ ...edit, offer: e.target.value })} />
                  <input className={input} placeholder="Notas internas (contacto en la institución, vigencia…)" value={edit.notes ?? ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
                  <div className="grid grid-cols-5 gap-2 text-xs">
                    <label>Importe total que cobra el ERP<input className={input} placeholder="99.90" value={edit.price ?? ""} onChange={(e) => setEdit({ ...edit, price: e.target.value })} /></label>
                    <label>Moneda<input className={input} placeholder="USD" value={edit.currency ?? "USD"} onChange={(e) => setEdit({ ...edit, currency: e.target.value })} /></label>
                    <label>Cuotas (1 = pago único)<input className={input} type="number" min={1} max={12} value={edit.installments ?? 1} onChange={(e) => setEdit({ ...edit, installments: Number(e.target.value) })} /></label>
                    <label>Importe de cada cuota<input className={input} placeholder="50" value={edit.installment_amount ?? ""} onChange={(e) => setEdit({ ...edit, installment_amount: e.target.value })} /></label>
                    <label>Meses entre cuotas<input className={input} type="number" min={1} max={12} value={edit.installment_months ?? 1} onChange={(e) => setEdit({ ...edit, installment_months: Number(e.target.value) })} /></label>
                  </div>
                  <div className="text-xs text-slate-400">Sin importe total, las fichas de esta institución cobran la tarifa general. El texto de la oferta es lo que explica el bot; estos campos son lo que el ERP cobra y concilia.</div>
                  <div className="flex items-center justify-between">
                    <label className="text-xs flex items-center gap-1.5"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> convenio activo (inactivo = el bot aplica la oferta general)</label>
                    <div className="flex gap-3">
                      <button onClick={() => setEdit(null)} className="text-slate-500 hover:underline">Cancelar</button>
                      <button onClick={guardar} className="rounded-md bg-brand text-white px-3 py-1">Guardar</button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium">{c.institution} <span className="text-xs text-slate-400 font-normal">· {p.porInstitucion[c.institution] ?? 0} contactos{c.active ? "" : " · inactivo"}</span></div>
                    <div className="text-slate-600 whitespace-pre-wrap">{c.offer}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{c.price != null ? `Cobra ${c.price} ${c.currency}${c.installments > 1 && c.installment_amount != null ? ` · ${c.installments} cuotas de ${c.installment_amount} cada ${c.installment_months} mes(es)` : " · pago único"}` : "Sin importe: cobra la tarifa general"}</div>
                    {c.notes && <div className="text-xs text-slate-400 mt-0.5">{c.notes}</div>}
                  </div>
                  {p.canEdit && <button onClick={() => setEdit(c)} className="text-slate-500 hover:text-slate-800 shrink-0" title="Editar"><Pencil className="h-4 w-4" /></button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

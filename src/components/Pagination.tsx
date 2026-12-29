import Link from "next/link";

/**
 * Paginación por enlaces (2026-12-29, pedido del usuario: listas de 10 en Leads).
 * Sin estado en el cliente: la página va en la URL (?page=n), así se comparte
 * y el servidor pide solo esas filas con .range().
 */
export const PAGE_SIZE = 10;

export function pagina(sp: Record<string, string | string[] | undefined>): number {
  const n = Number(typeof sp.page === "string" ? sp.page : 1);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}
export function rango(page: number): [number, number] {
  return [(page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1];
}

export function Pagination(p: { page: number; total: number; href: (page: number) => string; size?: number }) {
  const size = p.size ?? PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(p.total / size));
  if (p.total <= size) return <div className="text-xs text-slate-500">{p.total} registro{p.total === 1 ? "" : "s"}</div>;
  const desde = (p.page - 1) * size + 1, hasta = Math.min(p.total, p.page * size);
  const cls = (on: boolean) => `rounded-md border px-2.5 py-1 ${on ? "border-slate-300 bg-white hover:bg-slate-50" : "border-slate-200 text-slate-300 pointer-events-none"}`;
  return (
    <div className="flex items-center justify-between text-sm">
      <div className="text-xs text-slate-500">{desde}–{hasta} de {p.total}</div>
      <div className="flex items-center gap-1">
        <Link href={p.href(1)} className={cls(p.page > 1)} aria-disabled={p.page <= 1}>«</Link>
        <Link href={p.href(p.page - 1)} className={cls(p.page > 1)} aria-disabled={p.page <= 1}>Anterior</Link>
        <span className="px-2 text-xs text-slate-600">página {p.page} de {pages}</span>
        <Link href={p.href(p.page + 1)} className={cls(p.page < pages)} aria-disabled={p.page >= pages}>Siguiente</Link>
        <Link href={p.href(pages)} className={cls(p.page < pages)} aria-disabled={p.page >= pages}>»</Link>
      </div>
    </div>
  );
}

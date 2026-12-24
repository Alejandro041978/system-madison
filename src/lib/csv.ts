/**
 * Lector de CSV mínimo (RFC 4180): comillas, comas y saltos de línea dentro
 * de un campo. Sin dependencias. Se usa en el navegador para importar bancos
 * de conocimiento (2026-12-24, banco de Antuanet: 92 preguntas con respuestas
 * que contienen comas y URLs).
 */
/** Separador más probable de la primera línea: tabulador (pegado desde Excel), punto y coma (Excel en español) o coma. */
export function detectarSeparador(texto: string): string {
  const linea = texto.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  if (linea.includes("\t")) return "\t";
  if (linea.includes(";") && !linea.includes(",")) return ";";
  return ",";
}

export function parseCsv(texto: string, sep: string = detectarSeparador(texto)): string[][] {
  const filas: string[][] = [];
  let fila: string[] = [];
  let campo = "";
  let entreComillas = false;
  const t = texto.replace(/^\uFEFF/, "");
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (entreComillas) {
      if (c === '"') {
        if (t[i + 1] === '"') { campo += '"'; i++; } else entreComillas = false;
      } else campo += c;
      continue;
    }
    if (c === '"') entreComillas = true;
    else if (c === sep) { fila.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      fila.push(campo); campo = "";
      if (fila.some((x) => x.trim() !== "")) filas.push(fila);
      fila = [];
    } else campo += c;
  }
  fila.push(campo);
  if (fila.some((x) => x.trim() !== "")) filas.push(fila);
  return filas;
}

/** Cabeceras normalizadas (minúsculas, sin acentos ni espacios). */
export function normalizarCabecera(h: string): string {
  return h.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "_");
}

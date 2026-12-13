/**
 * Geração de CSV pura, sem banco. Pensada para abrir direto no Excel em pt-BR:
 * - separador ";" por padrão (o Excel brasileiro usa ";" como separador de lista);
 * - número com vírgula decimal quando o separador é ";";
 * - BOM UTF-8 no início, para acentos aparecerem certos;
 * - quebra de linha CRLF.
 */

export type CsvSeparator = "," | ";";
export type CsvCell = string | number | boolean | Date | null | undefined;

const BOM = "﻿";
const TIME_ZONE = "America/Sao_Paulo";
// Células de texto que começam com estes caracteres viram fórmula no Excel (CSV injection).
const FORMULA_START = /^[=+\-@\t\r]/;

const dateFormatter = new Intl.DateTimeFormat("pt-BR", {
  timeZone: TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** dd/mm/aaaa no fuso do produto (pt-BR). */
export function formatDateBr(date: Date): string {
  return dateFormatter.format(date);
}

export function formatCell(value: CsvCell, sep: CsvSeparator): string {
  if (value === null || value === undefined) return "";

  let text: string;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    text = formatDateBr(value);
  } else if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    // Números não recebem prefixo de proteção: "-5" é um valor legítimo.
    text = sep === ";" ? String(value).replace(".", ",") : String(value);
    return quoteIfNeeded(text, sep);
  } else if (typeof value === "boolean") {
    text = value ? "sim" : "não";
  } else {
    text = value;
  }

  if (FORMULA_START.test(text)) text = `'${text}`;
  return quoteIfNeeded(text, sep);
}

function quoteIfNeeded(text: string, sep: CsvSeparator): string {
  if (text.includes(sep) || /["\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsv(header: string[], rows: CsvCell[][], sep: CsvSeparator): string {
  const lines = [header, ...rows].map((row) => row.map((c) => formatCell(c, sep)).join(sep));
  return `${BOM}${lines.join("\r\n")}\r\n`;
}

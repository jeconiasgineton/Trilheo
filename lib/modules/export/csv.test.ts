import { describe, expect, it } from "vitest";
import { formatCell, toCsv } from "./csv";

describe("formatCell", () => {
  it("vazio para null e undefined", () => {
    expect(formatCell(null, ";")).toBe("");
    expect(formatCell(undefined, ";")).toBe("");
  });

  it("escapa aspas e envolve em aspas quando há separador ou quebra de linha", () => {
    expect(formatCell('diz "oi"', ";")).toBe('"diz ""oi"""');
    expect(formatCell("a;b", ";")).toBe('"a;b"');
    expect(formatCell("linha 1\nlinha 2", ",")).toBe('"linha 1\nlinha 2"');
  });

  it("não quebra texto com vírgula quando o separador é ponto e vírgula", () => {
    expect(formatCell("ok, feito", ";")).toBe("ok, feito");
  });

  it("neutraliza texto que começaria uma fórmula no Excel", () => {
    expect(formatCell("=SOMA(A1)", ";")).toBe("'=SOMA(A1)");
    expect(formatCell("+55 11", ";")).toBe("'+55 11");
    expect(formatCell("@usuario", ";")).toBe("'@usuario");
  });

  it("números: vírgula decimal com ';' e ponto com ','; negativos sem prefixo", () => {
    expect(formatCell(1234.5, ";")).toBe("1234,5");
    expect(formatCell(1234.5, ",")).toBe("1234.5");
    expect(formatCell(-5, ";")).toBe("-5");
    expect(formatCell(Number.NaN, ";")).toBe("");
  });

  it("datas em dd/mm/aaaa no fuso de São Paulo", () => {
    // 2026-12-13T02:00Z ainda é 12/12 em São Paulo (UTC-3)
    expect(formatCell(new Date("2026-12-13T02:00:00Z"), ";")).toBe("12/12/2026");
    expect(formatCell(new Date("2026-12-13T15:00:00Z"), ";")).toBe("13/12/2026");
  });

  it("booleanos em português", () => {
    expect(formatCell(true, ";")).toBe("sim");
    expect(formatCell(false, ";")).toBe("não");
  });
});

describe("toCsv", () => {
  it("começa com BOM, usa CRLF e termina com quebra", () => {
    const out = toCsv(["Nome", "Valor"], [["A", 1]], ";");
    expect(out.startsWith("﻿")).toBe(true);
    expect(out).toBe("﻿Nome;Valor\r\nA;1\r\n");
  });

  it("sem linhas de dados gera só o cabeçalho", () => {
    expect(toCsv(["X"], [], ",")).toBe("﻿X\r\n");
  });
});

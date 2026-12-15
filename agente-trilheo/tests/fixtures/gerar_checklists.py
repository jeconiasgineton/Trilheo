"""Gera 10 PDFs SINTÉTICOS de checklist (5 APROVADO, 5 REPROVADO) e o esperado.json correspondente.

Os dados são fictícios. Substitua/complemente pelos PDFs reais assim que forem enviados:
coloque-os em tests/fixtures/checklists/reais/ e ajuste esperado.json.
Uso: python tests/fixtures/gerar_checklists.py
"""

from __future__ import annotations

import json
from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

PASTA = Path(__file__).parent / "checklists"

MOTORISTAS = [
    "Carlos Eduardo Lima", "Fernanda Souza Reis", "José Antônio Prado", "Mariana Couto Dias", "Rafael Tavares Nunes",
    "Patrícia Moura Alves", "Gustavo Henrique Pires", "Aline Cardoso Vieira", "Marcos Vinicius Rocha", "Juliana Freitas Lobo",
]
PLACAS = ["ABC1D23", "BRA2E19", "QWE3R45", "XYZ9A87", "KLM4B56", "TUV1C20", "JHG5T76", "RTY2U34", "PQO8W90", "ZXC3V21"]
DATAS = ["03/03/2026", "04/03/2026", "05/03/2026", "09/03/2026", "10/03/2026", "11/03/2026", "12/03/2026", "16/03/2026", "17/03/2026", "18/03/2026"]
ITENS = [
    "Documentação do veículo conferida",
    "Cinto de segurança afixado",
    "Extintor dentro da validade",
    "Carga amarrada e travada",
    "Pneus em bom estado",
    "Sinalização e luzes funcionando",
]


def _respostas(aprovado: bool) -> list[tuple[str, bool, str]]:
    """Retorna (texto, marcado, resposta) por item. Aprovado: todos 'Sim'. Reprovado: ao menos um 'Não'."""
    saida = []
    for i, texto in enumerate(ITENS):
        if aprovado or i not in (2, 4):
            saida.append((texto, True, "Sim"))
        else:
            saida.append((texto, False, "Não"))
    return saida


def gerar() -> None:
    PASTA.mkdir(parents=True, exist_ok=True)
    esperado: dict[str, dict] = {}
    for n in range(10):
        aprovado = n < 5
        nome_arq = f"checklist_{'aprovado' if aprovado else 'reprovado'}_{n + 1:02d}.pdf"
        itens = _respostas(aprovado)
        situacao = "APROVADO" if aprovado else "REPROVADO"
        pdf = canvas.Canvas(str(PASTA / nome_arq), pagesize=A4)
        y = 800
        pdf.setFont("Helvetica-Bold", 14)
        pdf.drawString(50, y, "CHECKLIST DE CARGA E DESCARGA (DOCUMENTO DE TESTE)")
        y -= 30
        pdf.setFont("Helvetica", 11)
        for rotulo, valor in (("Motorista", MOTORISTAS[n]), ("Placa", PLACAS[n]), ("Data", DATAS[n])):
            pdf.drawString(50, y, f"{rotulo}: {valor}")
            y -= 18
        y -= 10
        for idx, (texto, marcado, resposta) in enumerate(itens, start=1):
            if resposta == "Sim":
                linha = f"{idx}. {texto}   {'[X] Sim' if marcado else '[ ] Sim'}"
            else:
                linha = f"{idx}. {texto}   [ ] Não"
            pdf.drawString(50, y, linha)
            y -= 18
        y -= 10
        pdf.drawString(50, y, f"Situação: {situacao}")
        pdf.save()
        esperado[nome_arq] = {
            "motorista": MOTORISTAS[n],
            "placa": PLACAS[n],
            "data": DATAS[n],
            "situacao": situacao,
            "itens": [{"texto": t, "marcado": m, "resposta": r} for t, m, r in itens],
        }
    (PASTA / "esperado.json").write_text(json.dumps(esperado, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"{len(esperado)} PDFs gerados em {PASTA}")


if __name__ == "__main__":
    gerar()

"""Extração dos PDFs de checklist: 10 exemplos sintéticos (5 aprovados, 5 reprovados)."""

from __future__ import annotations

import json
from datetime import date

import pytest
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

from agente_trilheo.documentos import ErroExtracao
from agente_trilheo.documentos.checklist_carga_descarga import ModeloChecklistCargaDescarga, interpretar_texto
from tests.conftest import PASTA_PDFS

ESPERADO = json.loads((PASTA_PDFS / "esperado.json").read_text(encoding="utf-8"))
MODELO = ModeloChecklistCargaDescarga()


def _iso(data_br: str) -> str:
    dia, mes, ano = data_br.split("/")
    return date(int(ano), int(mes), int(dia)).isoformat()


def test_ha_dez_exemplos_cinco_aprovados_e_cinco_reprovados():
    assert len(ESPERADO) == 10
    situacoes = [v["situacao"] for v in ESPERADO.values()]
    assert situacoes.count("APROVADO") == 5
    assert situacoes.count("REPROVADO") == 5


@pytest.mark.parametrize("nome", sorted(ESPERADO))
def test_extrai_campos_do_pdf(nome):
    esperado = ESPERADO[nome]
    dados = MODELO.extrair(PASTA_PDFS / nome)

    assert dados.motorista == esperado["motorista"]
    assert dados.placa == esperado["placa"]
    assert dados.data == _iso(esperado["data"])
    assert dados.situacao == esperado["situacao"]
    assert [(i.texto, i.marcado, i.resposta) for i in dados.itens] == [
        (i["texto"], i["marcado"], i["resposta"]) for i in esperado["itens"]
    ]
    assert MODELO.validar(dados) == []


@pytest.mark.parametrize("nome", sorted(ESPERADO))
def test_contexto_expoe_placeholders_do_playbook(nome):
    dados = MODELO.extrair(PASTA_PDFS / nome)
    ctx = MODELO.contexto(dados)["pdf"]
    assert ctx["placa"] == ESPERADO[nome]["placa"]
    assert ctx["data_br"] == ESPERADO[nome]["data"]
    assert ctx["caminho"].endswith(nome)
    assert len(ctx["itens"]) == 6


def test_reprovados_tem_ao_menos_um_nao():
    for nome, esperado in ESPERADO.items():
        respostas = [i["resposta"] for i in esperado["itens"]]
        if esperado["situacao"] == "REPROVADO":
            assert "Não" in respostas, nome
        else:
            assert "Não" not in respostas, nome


def test_placa_formato_antigo_e_normalizada():
    texto = "Motorista: Ana Lima\nPlaca: abc-1234\nData: 01/02/2026\nSituação: aprovado\nItem [X] Sim"
    dados = interpretar_texto(texto)
    assert dados.placa == "ABC1234"


def test_campos_ausentes_sao_reportados():
    dados = interpretar_texto("Placa: ABC1D23\nSituação: REPROVADO")
    assert MODELO.validar(dados) == ["motorista", "data", "itens"]


def test_data_invalida_nao_vira_iso():
    dados = interpretar_texto("Data: 31/02/2026")
    assert dados.data is None
    assert "data" in MODELO.validar(dados)


def test_linha_com_duas_opcoes_usa_a_marcada():
    dados = interpretar_texto("Luz ok [ ] Sim  [X] Não\nPneu [ ] Sim [ ] Não")
    assert (dados.itens[0].resposta, dados.itens[0].marcado) == ("Não", True)
    assert (dados.itens[1].resposta, dados.itens[1].marcado) == (None, False)
    assert dados.avisos == ["item sem marcação: Pneu"]


def test_pdf_sem_texto_gera_erro_de_extracao(tmp_path):
    caminho = tmp_path / "vazio.pdf"
    pdf = canvas.Canvas(str(caminho), pagesize=A4)
    pdf.showPage()
    pdf.save()
    with pytest.raises(ErroExtracao):
        MODELO.extrair(caminho)


def test_arquivo_corrompido_gera_erro_de_extracao(tmp_path):
    caminho = tmp_path / "corrompido.pdf"
    caminho.write_bytes(b"isto nao e um pdf")
    with pytest.raises(ErroExtracao):
        MODELO.extrair(caminho)


def test_layout_real_do_cliente_rotulos_e_data_iso():
    """Layout de um PDF real de teste: 'Nome do motorista', 'Placa do veículo', data ISO."""
    texto = (
        "Checklist de Inspeção de Motorista e Veículo\n"
        "Nome do motorista: Carlos Henrique Souza\n"
        "Placa do veículo: UDA4H32\n"
        "Data da inspeção: 2026-12-01\n"
        "Item Conforme\n"
        "CNH válida e na categoria exigida [X] Sim\n"
        "Freios testados [X] Sim\n"
        "Situação: APROVADO\n"
    )
    dados = interpretar_texto(texto)
    assert dados.motorista == "Carlos Henrique Souza"
    assert dados.placa == "UDA4H32"
    assert dados.data == "2026-12-01"
    assert dados.situacao == "APROVADO"
    assert len(dados.itens) == 2
    assert MODELO.validar(dados) == []

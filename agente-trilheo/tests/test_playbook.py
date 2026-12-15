from __future__ import annotations

import textwrap
from pathlib import Path

import pytest

from agente_trilheo.playbook import ErroPlaybook, ValorAusente, carregar_todos, resolver
from agente_trilheo.playbook.carregador import carregar_tarefa
from agente_trilheo.playbook.valores import buscar_caminho
from tests.conftest import PASTA_PLAYBOOKS

SISTEMA_OK = textwrap.dedent("""
    sistema: local
    url_base: http://127.0.0.1:9/
    dominios: [127.0.0.1]
""")


def _tarefa(passos: str, destino: str = "http://127.0.0.1:9/form", sistema: str = "local") -> str:
    return textwrap.dedent(f"""
        tarefa: t
        sistema: {sistema}
        modelo_documento: checklist_carga_descarga
        destino:
          url: {destino}
          ambiente: teste
        sucesso: {{tipo: nenhuma}}
        passos:
    """) + textwrap.indent(textwrap.dedent(passos), "  ")


def _carregar(tmp_path: Path, yaml_tarefa: str):
    sis = tmp_path / "s.yaml"
    sis.write_text(SISTEMA_OK, encoding="utf-8")
    tar = tmp_path / "t.yaml"
    tar.write_text(yaml_tarefa, encoding="utf-8")
    from agente_trilheo.playbook.carregador import carregar_sistema
    sistemas = {"local": carregar_sistema(sis)}
    return carregar_tarefa(tar, sistemas)


def test_playbooks_de_exemplo_sao_validos_e_pendentes():
    sistemas, tarefas = carregar_todos(PASTA_PLAYBOOKS)
    assert "trilheo" in sistemas
    tarefa = tarefas["checklist_carga_descarga"]
    assert len(tarefa.passos) == 8
    assert not tarefa.confirmada
    assert len(tarefa.passos_pendentes()) == 8  # tudo "a confirmar" até o treinamento


@pytest.mark.parametrize(
    "passos, trecho",
    [
        ("- id: a\n  acao: pular\n  verificacao: {tipo: nenhuma}\n", "ação inválida"),
        ("- id: a\n  acao: clicar\n  alvo: {principal: {papel: button, nome: X}}\n", "sem verificação"),
        ("- id: a\n  acao: navegar\n  url: https://exemplo.com/\n  verificacao: {tipo: nenhuma}\n", "fora dos domínios"),
        ("- id: a\n  acao: navegar\n  verificacao: {tipo: nenhuma}\n", "exige url"),
        ("- id: a\n  acao: clicar\n  alvo: {principal: {papel: button, nome: X, css: 'a'}}\n  verificacao: {tipo: nenhuma}\n", "exatamente um tipo"),
        ("- id: a\n  acao: marcar\n  para_cada: itens\n  alvo: {principal: {css: 'x'}}\n  valor: '{item.marcado}'\n  verificacao: {tipo: nenhuma}\n", "para_cada"),
        ("- id: a\n  acao: clicar\n  alvo: {principal: {css: 'x'}}\n  verificacao: {tipo: nenhuma}\n- id: a\n  acao: clicar\n  alvo: {principal: {css: 'x'}}\n  verificacao: {tipo: nenhuma}\n", "repetidos"),
        ("- id: a\n  acao: clicar\n  status: talvez\n  alvo: {principal: {css: 'x'}}\n  verificacao: {tipo: nenhuma}\n", "status inválido"),
        ("- id: a\n  acao: preencher\n  alvo: {principal: {css: 'x'}}\n  verificacao: {tipo: valor}\n  valor: 'x'\n", "exige 'valor'"),
    ],
)
def test_playbook_invalido_e_recusado(tmp_path, passos, trecho):
    with pytest.raises(ErroPlaybook, match=trecho):
        _carregar(tmp_path, _tarefa(passos))


def test_destino_fora_da_allowlist_e_recusado(tmp_path):
    with pytest.raises(ErroPlaybook, match="destino.url fora"):
        _carregar(tmp_path, _tarefa("- id: a\n  acao: clicar\n  alvo: {principal: {css: 'x'}}\n  verificacao: {tipo: nenhuma}\n", destino="https://evil.example/form"))


def test_sistema_com_url_fora_da_allowlist_e_recusado(tmp_path):
    ruim = tmp_path / "s.yaml"
    ruim.write_text("sistema: x\nurl_base: https://evil.example/\ndominios: [trilheo.vercel.app]\n", encoding="utf-8")
    with pytest.raises(ErroPlaybook, match="url_base fora"):
        from agente_trilheo.playbook.carregador import carregar_sistema
        carregar_sistema(ruim)


CTX = {
    "pdf": {
        "placa": "ABC1D23",
        "motorista": "Ana Lima",
        "caminho": "C:/x/a.pdf",
        "itens": [{"texto": "Cinto", "marcado": True, "resposta": "Sim"}],
    }
}


def test_placeholder_simples_e_composto():
    assert resolver("{pdf.placa}", CTX) == "ABC1D23"
    assert resolver("Placa {pdf.placa} de {pdf.motorista}", CTX) == "Placa ABC1D23 de Ana Lima"


def test_placeholder_de_item_preserva_booleano():
    assert resolver("{pdf.itens[0].marcado}", CTX) is True


def test_placeholder_ausente_falha_explicitamente():
    with pytest.raises(ValorAusente):
        resolver("{pdf.nao_existe}", CTX)
    with pytest.raises(ValorAusente):
        resolver("{pdf.itens[9].texto}", CTX)


def test_segredo_so_e_resolvido_quando_solicitado():
    chamados = []

    def segredo(nome):
        chamados.append(nome)
        return "valor-secreto"

    assert resolver("{segredo.trilheo.senha}", CTX, segredo) == "valor-secreto"
    assert chamados == ["trilheo.senha"]
    with pytest.raises(ValorAusente):
        resolver("{segredo.trilheo.senha}", CTX)


def test_para_cada_expande_uma_vez_por_item():
    itens = buscar_caminho(CTX, "pdf.itens")
    assert len(itens) == 1
    assert buscar_caminho(CTX, "pdf.placa") == "ABC1D23"

from __future__ import annotations

import asyncio
import json

from agente_trilheo.navegador.gravador import EventoGravado
from agente_trilheo.playbook import carregar_todos
from agente_trilheo.playbook.carregador import carregar_tarefa
from agente_trilheo.treinamento import conversor, linguagem
from agente_trilheo.treinamento.rascunho import escrever_rascunho, montar_tarefa, promover
from tests.conftest import PASTA_PDFS, PASTA_PLAYBOOKS
from agente_trilheo.documentos.checklist_carga_descarga import ModeloChecklistCargaDescarga

AMOSTRA = ModeloChecklistCargaDescarga().contexto(
    ModeloChecklistCargaDescarga().extrair(PASTA_PDFS / "checklist_aprovado_01.pdf")
)


def _eventos_gravados():
    return [
        EventoGravado(tipo="navegacao", url="http://127.0.0.1:9/forms/checklist"),
        EventoGravado(tipo="preencher", alvo={"rotulo": "Placa", "tag": "input", "testid": "campo-placa", "papel": "textbox"}, valor="ABC1D23"),
        EventoGravado(tipo="preencher", alvo={"rotulo": "Placa", "tag": "input", "testid": "campo-placa", "papel": "textbox"}, valor="ABC1D23"),
        EventoGravado(tipo="preencher", alvo={"rotulo": "Motorista", "tag": "input", "papel": "textbox"}, valor="Carlos Eduardo Lima"),
        EventoGravado(tipo="preencher", alvo={"rotulo": "Senha", "tag": "input", "papel": "textbox", "tipo_campo": "password"}, valor=None, sensivel=True),
        EventoGravado(tipo="marcar", alvo={"papel": "checkbox", "nome": "Cinto de segurança afixado", "tag": "input", "rotulo": "Cinto de segurança afixado"}, marcado=True),
        EventoGravado(tipo="marcar", alvo={"papel": "checkbox", "nome": "Extintor dentro da validade", "tag": "input", "rotulo": "Extintor dentro da validade"}, marcado=False),
        EventoGravado(tipo="arquivo", alvo={"css": "#pdf", "tag": "input", "tipo_campo": "file"}, valor="checklist.pdf"),
        EventoGravado(tipo="clique", alvo={"papel": "button", "nome": "Salvar", "texto": "Salvar", "tag": "button", "css": "#salvar"}),
    ]


def test_conversor_gera_placeholders_segredo_itens_e_envio():
    passos = conversor.converter(_eventos_gravados(), amostra=AMOSTRA, url_tela="http://127.0.0.1:9/forms/checklist")
    por_id = {p["id"]: p for p in passos}

    placa = next(p for p in passos if p.get("valor") == "{pdf.placa}")
    assert placa["acao"] == "preencher"
    assert placa["alvo"]["principal"] == {"testid": "campo-placa"}
    assert "{segredo.senha}" in [p.get("valor") for p in passos]
    # A tela de destino vira {tarefa.url}: a URL não fica gravada no playbook
    assert passos[0]["acao"] == "navegar" and passos[0]["url"] == "{tarefa.url}"

    # Duplicidade de preenchimento do mesmo campo não gera dois passos seguidos de placa
    assert sum(1 for p in passos if p.get("valor") == "{pdf.placa}") == 1

    # Itens marcados viram um único passo para_cada, com seletor templado
    itens = [p for p in passos if p.get("para_cada") == "pdf.itens"]
    assert len(itens) == 1
    assert itens[0]["alvo"]["principal"] == {"papel": "checkbox", "nome": "{item.texto}"}
    assert itens[0]["valor"] == "{item.marcado}"

    assert por_id["anexar_pdf"]["valor"] == "{pdf.caminho}"
    envio = [p for p in passos if p.get("envio")]
    assert len(envio) == 1 and envio[0]["alvo"]["principal"] == {"papel": "button", "nome": "Salvar"}
    assert all(p["status"] == "a_confirmar" for p in passos)


def test_rascunho_gerado_passa_na_validacao_e_pode_ser_promovido(tmp_path):
    perfis, _ = carregar_todos(PASTA_PLAYBOOKS)
    passos = conversor.converter(_eventos_gravados(), amostra=AMOSTRA, url_tela="http://127.0.0.1:9/forms/checklist")
    dados = montar_tarefa("checklist_teste", "trilheo", passos, modelo_documento="checklist_carga_descarga")
    rascunho = escrever_rascunho(tmp_path / "checklist_teste.rascunho.yaml", dados)
    tarefa = carregar_tarefa(rascunho, perfis)
    assert len(tarefa.passos) == len(passos)
    assert not tarefa.confirmada

    # Sem revisar, a promoção é recusada
    import pytest
    from agente_trilheo.playbook import ErroPlaybook
    with pytest.raises(ErroPlaybook, match="ainda a confirmar"):
        promover(rascunho, perfis)

    # Após o usuário revisar e marcar cada passo como confirmado, a promoção gera a tarefa executável
    texto = rascunho.read_text(encoding="utf-8").replace("status: a_confirmar", "status: confirmado")
    rascunho.write_text(texto, encoding="utf-8")
    final = promover(rascunho, perfis)
    assert final.name == "checklist_teste.yaml"
    assert carregar_tarefa(final, perfis).confirmada


def test_linguagem_natural_valida_saida_do_modelo(monkeypatch):
    passos_gravados = [{"id": "p1", "acao": "clicar", "alvo": {"principal": {"testid": "x"}}, "status": "a_confirmar"}]
    resposta = "Claro!\n" + json.dumps([
        {"id": "placa", "acao": "preencher", "alvo": {"principal": {"rotulo": "Placa"}}, "valor": "{pdf.placa}"},
        {"id": "p1", "acao": "clicar", "alvo": {"principal": {"testid": "x"}}, "status": "confirmado"},
    ])

    async def falso(prompt, sistema, modelo):
        assert "Placa" in prompt or "placa" in prompt.lower() or "Passos gravados" in prompt
        return resposta

    monkeypatch.setattr(linguagem.sdk, "consultar", falso)
    passos = asyncio.run(linguagem.planejar("primeiro placa, depois clique", passos_gravados, "claude-haiku-5-5"))
    assert [p["id"] for p in passos] == ["placa", "p1"]
    assert all(p["status"] == "a_confirmar" for p in passos)  # o modelo não pode confirmar nada sozinho
    assert all("verificacao" in p for p in passos)


def test_linguagem_natural_rejeita_resposta_sem_json(monkeypatch):
    async def falso(prompt, sistema, modelo):
        return "não consigo fazer isso"

    monkeypatch.setattr(linguagem.sdk, "consultar", falso)
    import pytest
    with pytest.raises(linguagem.RespostaInvalida):
        asyncio.run(linguagem.planejar("x", [], "claude-haiku-5-5"))

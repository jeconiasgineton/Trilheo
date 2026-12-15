"""Testes com Chromium real contra páginas locais (nunca contra o Trilheo)."""

from __future__ import annotations

import asyncio
import dataclasses
import shutil
from pathlib import Path

import pytest
import yaml

from agente_trilheo.navegador.executor import ExecutorTarefa
from agente_trilheo.navegador.gravador import Gravador
from agente_trilheo.navegador.login import garantir_login
from agente_trilheo.navegador.sessao import abrir_sessao
from agente_trilheo.playbook.carregador import carregar_sistema, carregar_tarefa
from agente_trilheo.politica import Politica
from agente_trilheo.documentos.checklist_carga_descarga import ModeloChecklistCargaDescarga
from tests.conftest import PASTA_PDFS, PASTA_PLAYBOOKS, requer_navegador

PDF = PASTA_PDFS / "checklist_reprovado_06.pdf"  # 2 itens marcados como Não


def _copiar_pdf(cfg, nome="checklist_reprovado_06.pdf") -> Path:
    destino = cfg.pasta_monitorada / nome
    shutil.copy(PDF, destino)
    return destino


def _playbooks_locais(tmp_path: Path, base: str) -> Path:
    """Copia o playbook de exemplo para tmp, aponta para a página local e confirma todos os passos."""
    pasta = tmp_path / "playbooks"
    (pasta / "sistemas").mkdir(parents=True)
    (pasta / "tarefas").mkdir(parents=True)
    sistema = {"sistema": "local", "url_base": base + "/", "dominios": ["127.0.0.1"]}
    (pasta / "sistemas" / "local.yaml").write_text(yaml.safe_dump(sistema), encoding="utf-8")

    with (PASTA_PLAYBOOKS / "tarefas" / "checklist_carga_descarga.yaml").open(encoding="utf-8") as arq:
        tarefa = yaml.safe_load(arq)
    tarefa["sistema"] = "local"
    tarefa["status"] = "confirmado"
    tarefa["destino"]["url"] = base + "/checklist_local.html"
    tarefa["destino"]["ambiente"] = "teste"
    tarefa["sucesso"] = {"tipo": "texto", "valor": "Checklist salvo com sucesso"}
    tarefa["passos"][0]["url"] = base + "/checklist_local.html"
    for passo in tarefa["passos"]:
        passo["status"] = "confirmado"
        if passo["id"] == "preencher_data":
            passo["valor"] = "{pdf.data_br}"
    (pasta / "tarefas" / "checklist_carga_descarga.yaml").write_text(yaml.safe_dump(tarefa, allow_unicode=True, sort_keys=False), encoding="utf-8")
    return pasta


@requer_navegador
def test_gravador_registra_acoes_e_nao_grava_senha(servidor_local, cfg_tmp):
    politica = Politica(cfg_tmp)
    pdf = _copiar_pdf(cfg_tmp)

    async def cenario():
        async with abrir_sessao(politica, visivel=False) as (contexto, pagina):
            gravador = Gravador()
            await gravador.iniciar(contexto, pagina)
            await pagina.goto(f"{servidor_local}/login_local.html", wait_until="domcontentloaded")
            await pagina.get_by_label("Senha").fill("MinhaSenhaSecreta1")
            await pagina.get_by_label("Senha").press("Tab")
            await pagina.get_by_label("E-mail").fill("operador@teste.local")
            await pagina.get_by_label("E-mail").press("Tab")
            await pagina.get_by_role("button", name="Entrar").click()
            await pagina.wait_for_url("**/checklist_local.html")
            await pagina.get_by_label("Placa").fill("ABC1D23")
            await pagina.get_by_label("Placa").press("Tab")
            await pagina.get_by_label("Situação").select_option("REPROVADO")
            await pagina.get_by_role("checkbox", name="Cinto de segurança afixado").check()
            await pagina.set_input_files("#pdf", str(pdf))
            await pagina.get_by_role("button", name="Salvar").click()
            await pagina.wait_for_timeout(600)
            gravador.parar()
            return gravador.eventos

    eventos = asyncio.run(cenario())
    tipos = [e.tipo for e in eventos]
    assert "navegacao" in tipos
    assert ("preencher", "ABC1D23") in [(e.tipo, e.valor) for e in eventos if e.tipo == "preencher"]
    assert ("selecionar", "REPROVADO") in [(e.tipo, e.valor) for e in eventos]
    assert any(e.tipo == "marcar" and e.marcado is True and e.alvo["nome"].startswith("Cinto") for e in eventos)
    assert any(e.tipo == "arquivo" and e.valor == pdf.name for e in eventos)
    assert any(e.tipo == "clique" and (e.alvo or {}).get("nome") == "Salvar" for e in eventos)
    senhas = [e for e in eventos if e.alvo and e.alvo.get("tipo_campo") == "password"]
    assert senhas and all(e.valor is None and e.sensivel for e in senhas)
    assert "MinhaSenhaSecreta1" not in repr([e.__dict__ for e in eventos])


@requer_navegador
def test_execucao_dry_run_nao_envia_e_execucao_real_envia(servidor_local, cfg_tmp, tmp_path):
    pasta = _playbooks_locais(tmp_path, servidor_local)
    sistemas = {"local": carregar_sistema(pasta / "sistemas" / "local.yaml")}
    tarefa = carregar_tarefa(pasta / "tarefas" / "checklist_carga_descarga.yaml", sistemas)
    pdf = _copiar_pdf(cfg_tmp)
    modelo = ModeloChecklistCargaDescarga()
    contexto = modelo.contexto(modelo.extrair(pdf))
    politica = Politica(cfg_tmp)

    async def executar(enviar: bool):
        async with abrir_sessao(politica, visivel=False) as (_, pagina):
            await pagina.goto(tarefa.destino_url)
            executor = ExecutorTarefa(pagina, tarefa, sistemas["local"], contexto, politica,
                                      enviar=enviar, obter_segredo=lambda n: "x")
            return await executor.executar()

    seco = asyncio.run(executar(enviar=False))
    assert seco.sucesso, seco.erro
    assert not seco.enviado
    assert any(p.id == "salvar_formulario" and p.status == "suprimido" for p in seco.passos)
    marcados = [p for p in seco.passos if p.id == "marcar_itens_checklist"]
    assert len(marcados) == 6  # um passo por item do PDF

    real = asyncio.run(executar(enviar=True))
    assert real.sucesso, real.erro
    assert real.enviado


@requer_navegador
def test_navegador_bloqueia_dominio_fora_da_allowlist(servidor_local, cfg_tmp):
    politica = Politica(dataclasses.replace(cfg_tmp, dominios_permitidos=("trilheo.vercel.app",)))

    async def cenario():
        async with abrir_sessao(politica, visivel=False) as (_, pagina):
            await pagina.goto(f"{servidor_local}/checklist_local.html", timeout=5000)

    with pytest.raises(Exception):
        asyncio.run(cenario())


@requer_navegador
def test_login_preenche_credenciais_e_so_quando_necessario(servidor_local, cfg_tmp, tmp_path):
    pasta = _playbooks_locais(tmp_path, servidor_local)
    dados = yaml.safe_load((pasta / "sistemas" / "local.yaml").read_text(encoding="utf-8"))
    dados["login"] = {
        "status": "confirmado",
        "url": servidor_local + "/login_local.html",
        "usuario": {"principal": {"rotulo": "E-mail"}},
        "senha": {"principal": {"rotulo": "Senha"}},
        "entrar": {"principal": {"papel": "button", "nome": "Entrar"}},
        "segredos": {"usuario": "trilheo.usuario", "senha": "trilheo.senha"},
    }
    (pasta / "sistemas" / "local.yaml").write_text(yaml.safe_dump(dados), encoding="utf-8")
    sistema = carregar_sistema(pasta / "sistemas" / "local.yaml")
    politica = Politica(cfg_tmp)
    usados = []

    def segredo(nome):
        usados.append(nome)
        # o campo de usuário é type=email: o navegador só submete com um e-mail válido
        return "operador@teste.local" if nome == "trilheo.usuario" else "senha-de-teste"

    async def cenario():
        async with abrir_sessao(politica, visivel=False) as (_, pagina):
            await pagina.goto(servidor_local + "/login_local.html")
            fez_login = await garantir_login(pagina, sistema, segredo, timeout_ms=1500)
            await pagina.goto(servidor_local + "/checklist_local.html")
            depois = await garantir_login(pagina, sistema, segredo, timeout_ms=800)
            return fez_login, depois

    fez, depois = asyncio.run(cenario())
    assert fez is True
    assert depois is False  # já autenticado: não tenta login de novo
    assert usados == ["trilheo.usuario", "trilheo.senha"]

"""Testes com Chromium real contra páginas locais (nunca contra sistemas reais)."""

from __future__ import annotations

import asyncio
import dataclasses
import shutil
from pathlib import Path

import pytest
import yaml

from agente_trilheo.configuracao import SistemaConfig
from agente_trilheo.documentos.checklist_carga_descarga import ModeloChecklistCargaDescarga
from agente_trilheo.navegador.executor import ExecutorTarefa
from agente_trilheo.navegador.gravador import Gravador
from agente_trilheo.navegador.login import garantir_login
from agente_trilheo.navegador.sessao import abrir_sessao
from agente_trilheo.playbook.carregador import carregar_perfil, carregar_tarefa
from agente_trilheo.politica import Politica
from tests.conftest import PASTA_PDFS, PASTA_PLAYBOOKS, requer_navegador

PDF = PASTA_PDFS / "checklist_reprovado_06.pdf"  # itens 3 e 5 marcados como Não


def _copiar_pdf(cfg, nome="checklist_reprovado_06.pdf") -> Path:
    destino = cfg.pasta_monitorada / nome
    shutil.copy(PDF, destino)
    return destino


def _playbooks_locais(tmp_path: Path) -> Path:
    """Copia o playbook de exemplo para tmp (sem URL), com login de teste e passos confirmados."""
    pasta = tmp_path / "playbooks"
    (pasta / "perfis").mkdir(parents=True)
    (pasta / "tarefas").mkdir(parents=True)
    with (PASTA_PLAYBOOKS / "perfis" / "trilheo.yaml").open(encoding="utf-8") as arq:
        perfil = yaml.safe_load(arq)
    perfil["login"]["status"] = "confirmado"
    (pasta / "perfis" / "trilheo.yaml").write_text(yaml.safe_dump(perfil, allow_unicode=True), encoding="utf-8")

    with (PASTA_PLAYBOOKS / "tarefas" / "checklist_carga_descarga.yaml").open(encoding="utf-8") as arq:
        tarefa = yaml.safe_load(arq)
    tarefa["status"] = "confirmado"
    tarefa["sucesso"] = {"tipo": "texto", "valor": "Checklist salvo com sucesso"}
    for passo in tarefa["passos"]:
        passo["status"] = "confirmado"
        if passo["id"] == "preencher_data":
            passo["valor"] = "{pdf.data_br}"
    (pasta / "tarefas" / "checklist_carga_descarga.yaml").write_text(
        yaml.safe_dump(tarefa, allow_unicode=True, sort_keys=False), encoding="utf-8"
    )
    return pasta


def _perfil_e_tarefa(tmp_path: Path):
    pasta = _playbooks_locais(tmp_path)
    perfil = carregar_perfil(pasta / "perfis" / "trilheo.yaml")
    tarefa = carregar_tarefa(pasta / "tarefas" / "checklist_carga_descarga.yaml", {perfil.nome: perfil})
    return perfil, tarefa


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
    assert "navegacao" in [e.tipo for e in eventos]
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
    perfil, tarefa = _perfil_e_tarefa(tmp_path)
    url_tela = servidor_local + "/checklist_local.html"
    pdf = _copiar_pdf(cfg_tmp)
    modelo = ModeloChecklistCargaDescarga()
    contexto = {**modelo.contexto(modelo.extrair(pdf)), "tarefa": {"url": url_tela}}
    politica = Politica(cfg_tmp)

    async def executar(enviar: bool):
        async with abrir_sessao(politica, visivel=False) as (_, pagina):
            await pagina.goto(url_tela)
            executor = ExecutorTarefa(pagina, tarefa, contexto, politica, enviar=enviar, obter_segredo=lambda n: "x")
            return await executor.executar()

    seco = asyncio.run(executar(enviar=False))
    assert seco.sucesso, seco.erro
    assert not seco.enviado
    assert any(p.id == "salvar_formulario" and p.status == "suprimido" for p in seco.passos)
    assert len([p for p in seco.passos if p.id == "marcar_itens_checklist"]) == 6  # um por item do PDF

    real = asyncio.run(executar(enviar=True))
    assert real.sucesso, real.erro
    assert real.enviado


@requer_navegador
def test_navegador_bloqueia_dominio_fora_da_allowlist(servidor_local, cfg_tmp):
    outro = SistemaConfig(nome="outro", perfil="trilheo", url="https://app.exemplo.test/", usuario="u")
    politica = Politica(dataclasses.replace(cfg_tmp, sistemas={"outro": outro}, tarefas={}))

    async def cenario():
        async with abrir_sessao(politica, visivel=False) as (_, pagina):
            await pagina.goto(f"{servidor_local}/checklist_local.html", timeout=5000)

    with pytest.raises(Exception):
        asyncio.run(cenario())


@requer_navegador
def test_login_usa_credenciais_do_sistema_e_so_quando_necessario(servidor_local, cfg_tmp, tmp_path):
    perfil, _ = _perfil_e_tarefa(tmp_path)
    politica = Politica(cfg_tmp)
    usados = []

    def segredo(campo):
        usados.append(campo)
        return "operador@teste.local" if campo == "usuario" else "senha-de-teste"

    async def cenario():
        async with abrir_sessao(politica, visivel=False) as (_, pagina):
            await pagina.goto(servidor_local + "/login_local.html")
            fez_login = await garantir_login(pagina, perfil, segredo, timeout_ms=1500)
            await pagina.goto(servidor_local + "/checklist_local.html")
            depois = await garantir_login(pagina, perfil, segredo, timeout_ms=800)
            return fez_login, depois

    fez, depois = asyncio.run(cenario())
    assert fez is True
    assert depois is False  # já autenticado: não tenta login de novo
    assert usados == ["usuario", "senha"]


@requer_navegador
def test_login_reenche_usuario_quando_a_pagina_limpa_o_campo(cfg_tmp, tmp_path):
    """Reproduz o caso real: a página limpa o e-mail logo após o preenchimento (hidratação)."""
    perfil, _ = _perfil_e_tarefa(tmp_path)
    politica = Politica(cfg_tmp)
    html = """
    <form id="f">
      <label for="e">E-mail</label><input id="e" type="email">
      <label for="s">Senha</label><input id="s" type="password">
      <button type="button" id="b">Entrar</button>
    </form>
    <script>
      setTimeout(() => { document.getElementById('e').value = ''; }, 300);
      document.getElementById('b').onclick = () => {
        if (document.getElementById('e').value) document.getElementById('f').style.display = 'none';
      };
    </script>"""

    async def cenario():
        async with abrir_sessao(politica, visivel=False) as (_, pagina):
            await pagina.set_content(html)
            return await garantir_login(pagina, perfil, lambda c: "op@teste.local" if c == "usuario" else "s3nha", timeout_ms=1500)

    assert asyncio.run(cenario()) is True

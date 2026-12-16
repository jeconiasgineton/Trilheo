"""Executa uma tarefa confirmada num sistema cadastrado: abre o navegador, faz login e executa os passos."""

from __future__ import annotations

import logging
from typing import Any

from agente_trilheo import segredos
from agente_trilheo.configuracao import Configuracao, SistemaConfig
from agente_trilheo.navegador.executor import ExecutorTarefa, ResultadoExecucao, TarefaNaoConfirmada
from agente_trilheo.navegador.login import FalhaLogin, garantir_login
from agente_trilheo.navegador.sessao import abrir_sessao
from agente_trilheo.playbook.modelos import Perfil, Tarefa
from agente_trilheo.politica import Politica

log = logging.getLogger("agente_trilheo.execucao")


async def executar_com_navegador(
    tarefa: Tarefa,
    perfil: Perfil,
    sistema: SistemaConfig,
    url_tela: str,
    contexto: dict[str, Any],
    cfg: Configuracao,
    politica: Politica,
    *,
    enviar: bool,
) -> ResultadoExecucao:
    if not tarefa.confirmada:
        raise TarefaNaoConfirmada("tarefa não confirmada: " + ", ".join(tarefa.passos_pendentes()))
    if perfil.login and perfil.login.get("status") != "confirmado":
        raise TarefaNaoConfirmada(f"login do perfil '{perfil.nome}' ainda não confirmado")
    if enviar:
        politica.exigir_envio(sistema.ambiente)
    politica.exigir_dominio(sistema.url)
    politica.exigir_dominio(url_tela)

    contexto_completo = {
        **contexto,
        "sistema": {"nome": sistema.nome, "url": sistema.url},
        "tarefa": {"url": url_tela},
    }

    def obter_segredo(campo: str) -> str:
        return segredos.valor_segredo(sistema.nome, campo, sistema.usuario)

    async with abrir_sessao(politica, visivel=cfg.navegador_visivel) as (_contexto, pagina):
        await pagina.goto(sistema.url, wait_until="domcontentloaded")
        await pagina.goto(url_tela, wait_until="domcontentloaded")
        try:
            if await garantir_login(pagina, perfil, obter_segredo):
                await pagina.goto(url_tela, wait_until="domcontentloaded")
        except FalhaLogin as erro:
            return ResultadoExecucao(sucesso=False, erro=str(erro))

        executor = ExecutorTarefa(
            pagina,
            tarefa,
            contexto_completo,
            politica,
            enviar=enviar,
            obter_segredo=obter_segredo,
        )
        return await executor.executar()

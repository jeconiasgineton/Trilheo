"""Abre o navegador, faz login se necessário e executa a tarefa confirmada."""

from __future__ import annotations

import logging
from typing import Any

from agente_trilheo import segredos
from agente_trilheo.configuracao import Configuracao
from agente_trilheo.navegador.executor import ExecutorTarefa, ResultadoExecucao, TarefaNaoConfirmada
from agente_trilheo.navegador.login import FalhaLogin, garantir_login
from agente_trilheo.navegador.sessao import abrir_sessao
from agente_trilheo.playbook.modelos import Sistema, Tarefa
from agente_trilheo.politica import Politica

log = logging.getLogger("agente_trilheo.execucao")


async def executar_com_navegador(
    tarefa: Tarefa,
    sistema: Sistema,
    contexto: dict[str, Any],
    cfg: Configuracao,
    politica: Politica,
    *,
    enviar: bool,
) -> ResultadoExecucao:
    if not tarefa.confirmada:
        raise TarefaNaoConfirmada("tarefa não confirmada: " + ", ".join(tarefa.passos_pendentes()))
    if sistema.login and sistema.login.get("status") != "confirmado":
        raise TarefaNaoConfirmada("login do sistema ainda não confirmado no playbook")
    politica.exigir_dominio(tarefa.destino_url)

    async with abrir_sessao(politica, visivel=cfg.navegador_visivel) as (_contexto, pagina):
        await pagina.goto(tarefa.destino_url, wait_until="domcontentloaded")
        try:
            if await garantir_login(pagina, sistema, segredos.valor_segredo):
                await pagina.goto(tarefa.destino_url, wait_until="domcontentloaded")
        except FalhaLogin as erro:
            return ResultadoExecucao(sucesso=False, erro=str(erro))

        executor = ExecutorTarefa(
            pagina,
            tarefa,
            sistema,
            contexto,
            politica,
            enviar=enviar,
            obter_segredo=segredos.valor_segredo,
        )
        return await executor.executar()

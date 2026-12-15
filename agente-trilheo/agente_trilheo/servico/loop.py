"""Laço do monitor: varre a pasta, entrega arquivos estáveis ao processador, uma tarefa por vez."""

from __future__ import annotations

import asyncio
import logging

from agente_trilheo.configuracao import Configuracao
from agente_trilheo.monitor import MonitorPasta
from agente_trilheo.politica import Politica
from agente_trilheo.registro import RegistroProcessados
from agente_trilheo.servico.processador import Processador

log = logging.getLogger("agente_trilheo.servico")


async def rodar_monitor(
    cfg: Configuracao,
    politica: Politica,
    registro: RegistroProcessados,
    processador: Processador,
    parar: asyncio.Event,
) -> None:
    interrompidos = registro.marcar_interrompidos()
    for item in interrompidos:
        log.error("%s estava em processamento quando o agente parou: não reenviado automaticamente", item.nome)

    monitor = MonitorPasta(cfg.pasta_monitorada, politica, estabilidade_s=cfg.estabilidade_s)
    log.info("monitorando %s (varredura a cada %.1fs)", cfg.pasta_monitorada, cfg.intervalo_varredura_s)
    while not parar.is_set():
        for arquivo in monitor.varrer():
            if parar.is_set():
                break
            await processador.processar(arquivo)
        try:
            await asyncio.wait_for(parar.wait(), timeout=cfg.intervalo_varredura_s)
        except asyncio.TimeoutError:
            pass
    log.info("monitor encerrado")

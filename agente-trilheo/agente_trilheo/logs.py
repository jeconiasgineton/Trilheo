"""Log rotativo em %APPDATA%\\AgenteTrilheo\\logs, sempre com máscara de dados sensíveis."""

from __future__ import annotations

import logging
import logging.handlers
from pathlib import Path

from agente_trilheo import caminhos
from agente_trilheo.mascaramento import FiltroMascara

NOME_ARQUIVO = "agente.log"


def configurar_logs(nivel: str = "INFO", pasta: Path | None = None, console: bool = True) -> Path:
    pasta = pasta or caminhos.pasta_logs()
    pasta.mkdir(parents=True, exist_ok=True)
    caminho = pasta / NOME_ARQUIVO

    raiz = logging.getLogger("agente_trilheo")
    raiz.setLevel(nivel)
    raiz.handlers.clear()
    formato = logging.Formatter("%(asctime)s %(levelname)-7s %(name)s: %(message)s")
    filtro = FiltroMascara()

    arquivo = logging.handlers.RotatingFileHandler(
        caminho, maxBytes=5 * 1024 * 1024, backupCount=10, encoding="utf-8"
    )
    arquivo.setFormatter(formato)
    arquivo.addFilter(filtro)
    raiz.addHandler(arquivo)

    if console:
        fluxo = logging.StreamHandler()
        fluxo.setFormatter(formato)
        fluxo.addFilter(filtro)
        raiz.addHandler(fluxo)
    return caminho

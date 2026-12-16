"""Caminhos padrão do agente. No Windows ficam em %APPDATA%\\AgenteTrilheo."""

from __future__ import annotations

import os
import sys
from pathlib import Path

NOME_APP = "AgenteTrilheo"


def pasta_dados() -> Path:
    base = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
    return Path(base) / NOME_APP


def pasta_logs() -> Path:
    return pasta_dados() / "logs"


def caminho_registro() -> Path:
    return pasta_dados() / "registro.db"


def caminho_config_padrao() -> Path:
    override = os.environ.get("AGENTE_CONFIG")
    if override:
        return Path(override)
    return pasta_dados() / "agente.yaml"


def pasta_raiz_app() -> Path:
    """Pasta do executável (instalado/PyInstaller) ou raiz do projeto (desenvolvimento)."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).parent
    return Path(__file__).resolve().parent.parent


def pasta_playbooks_padrao() -> Path:
    return pasta_raiz_app() / "playbooks"


def pasta_navegadores_empacotados() -> Path | None:
    """Chromium do Playwright empacotado junto com o instalador, se existir."""
    candidata = pasta_raiz_app() / "navegadores"
    return candidata if candidata.is_dir() else None


def pasta_playbooks_usuario() -> Path:
    """Playbooks editáveis pelo usuário (treinamento grava aqui). Program Files é somente leitura."""
    return pasta_dados() / "playbooks"


def semear_playbooks_usuario() -> None:
    """Na primeira execução, copia os playbooks do programa para a pasta do usuário.
    Nunca sobrescreve arquivos que já existem lá (eles podem ter sido treinados)."""
    import shutil

    destino = pasta_playbooks_usuario()
    origem = pasta_playbooks_padrao()
    if not origem.is_dir() or origem.resolve() == destino.resolve():
        return
    for arquivo in origem.rglob("*.yaml"):
        alvo = destino / arquivo.relative_to(origem)
        if not alvo.exists():
            alvo.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(arquivo, alvo)

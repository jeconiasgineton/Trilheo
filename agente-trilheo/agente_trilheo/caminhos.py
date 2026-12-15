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

"""Movimentação de PDFs. Nunca apaga: só move, com a política de escrita aplicada."""

from __future__ import annotations

import shutil
from datetime import datetime
from pathlib import Path

from agente_trilheo.politica import Politica


def mover_arquivo(politica: Politica, origem: Path, pasta_destino: Path) -> Path:
    politica.exigir_leitura(origem)
    pasta_destino.mkdir(parents=True, exist_ok=True)
    destino = pasta_destino / origem.name
    if destino.exists():
        carimbo = datetime.now().strftime("%Y%m%d-%H%M%S")
        destino = pasta_destino / f"{origem.stem}__{carimbo}{origem.suffix}"
    politica.exigir_escrita(destino)
    shutil.move(str(origem), str(destino))
    return destino

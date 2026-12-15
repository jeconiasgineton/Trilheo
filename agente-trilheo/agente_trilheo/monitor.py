"""Monitor de pasta por varredura (polling), sem dependências do sistema operacional.

Regras:
- Ignora temporários (.tmp, .crdownload, .part, ~$...) e qualquer arquivo que não seja .pdf.
- Só entrega um arquivo quando o tamanho e a data de modificação ficaram estáveis por
  `estabilidade_s` segundos e o arquivo pode ser lido (não está travado pela escrita).
- Entrega cada versão (hash) de um arquivo uma única vez: a deduplicação final é do registro.
"""

from __future__ import annotations

import hashlib
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from agente_trilheo.politica import Politica

SUFIXOS_TEMPORARIOS = (".tmp", ".crdownload", ".part", ".partial", ".download", ".crdownloadpart")
PREFIXOS_TEMPORARIOS = ("~$", ".~", "~")


def eh_temporario(nome: str) -> bool:
    minusculo = nome.lower()
    return minusculo.endswith(SUFIXOS_TEMPORARIOS) or nome.startswith(PREFIXOS_TEMPORARIOS)


def eh_pdf(nome: str) -> bool:
    return nome.lower().endswith(".pdf") and not eh_temporario(nome)


def calcular_sha256(caminho: Path, bloco: int = 1024 * 1024) -> str:
    sha = hashlib.sha256()
    with caminho.open("rb") as arq:
        for pedaco in iter(lambda: arq.read(bloco), b""):
            sha.update(pedaco)
    return sha.hexdigest()


@dataclass(frozen=True)
class ArquivoPronto:
    caminho: Path
    sha256: str
    tamanho: int


@dataclass
class _Visto:
    assinatura: tuple[int, int]  # (tamanho, mtime_ns)
    desde: float
    entregue: bool = False


class MonitorPasta:
    def __init__(
        self,
        pasta: Path,
        politica: Politica,
        estabilidade_s: float = 2.0,
        relogio: Callable[[], float] = time.monotonic,
    ) -> None:
        self._pasta = pasta
        self._politica = politica
        self._estabilidade = estabilidade_s
        self._relogio = relogio
        self._vistos: dict[Path, _Visto] = {}

    def varrer(self) -> list[ArquivoPronto]:
        self._politica.exigir_leitura(self._pasta)
        if not self._pasta.is_dir():
            return []
        agora = self._relogio()
        presentes: set[Path] = set()
        prontos: list[ArquivoPronto] = []

        for caminho in sorted(self._pasta.iterdir()):
            if not caminho.is_file() or not eh_pdf(caminho.name):
                continue
            presentes.add(caminho)
            try:
                st = caminho.stat()
            except OSError:
                continue
            assinatura = (st.st_size, st.st_mtime_ns)
            visto = self._vistos.get(caminho)

            if visto is None or visto.assinatura != assinatura:
                # Novo ou ainda sendo escrito: reinicia a contagem de estabilidade.
                visto = _Visto(assinatura=assinatura, desde=agora)
                self._vistos[caminho] = visto
            if visto.entregue:
                continue
            if agora - visto.desde < self._estabilidade:
                continue
            try:
                sha = calcular_sha256(caminho)
            except OSError:
                continue  # travado por outro processo; tenta de novo na próxima varredura
            visto.entregue = True
            prontos.append(ArquivoPronto(caminho=caminho, sha256=sha, tamanho=assinatura[0]))

        for caminho in list(self._vistos):
            if caminho not in presentes:
                del self._vistos[caminho]
        return prontos

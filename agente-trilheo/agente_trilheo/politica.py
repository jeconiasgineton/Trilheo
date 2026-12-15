"""Política de permissões do agente.

- Lê somente a pasta monitorada.
- Escreve somente em _erro e _processados.
- Acessa somente domínios da allowlist.
- Envio ao sistema só em ambiente de teste (salvo permissão explícita).
"""

from __future__ import annotations

from pathlib import Path
from urllib.parse import urlparse

from agente_trilheo.configuracao import Configuracao


class ViolacaoPolitica(Exception):
    pass


def _dentro(caminho: Path, raiz: Path) -> bool:
    try:
        Path(caminho).resolve().relative_to(raiz.resolve())
        return True
    except ValueError:
        return False


class Politica:
    def __init__(self, cfg: Configuracao) -> None:
        self._cfg = cfg
        self._leitura = cfg.pasta_monitorada
        self._escrita = (cfg.pasta_erro, cfg.pasta_processados)

    def pode_ler(self, caminho: Path) -> bool:
        return _dentro(caminho, self._leitura)

    def pode_escrever(self, caminho: Path) -> bool:
        return any(_dentro(caminho, raiz) for raiz in self._escrita)

    def exigir_leitura(self, caminho: Path) -> None:
        if not self.pode_ler(caminho):
            raise ViolacaoPolitica(f"leitura fora da pasta monitorada: {caminho.name}")

    def exigir_escrita(self, caminho: Path) -> None:
        if not self.pode_escrever(caminho):
            raise ViolacaoPolitica(f"escrita fora de _erro/_processados: {caminho.name}")

    def dominio_permitido(self, url_ou_host: str) -> bool:
        host = (urlparse(url_ou_host).hostname or url_ou_host or "").lower()
        if not host:
            return False
        return any(host == d or host.endswith("." + d) for d in self._cfg.dominios_permitidos)

    def exigir_dominio(self, url: str) -> None:
        if not self.dominio_permitido(url):
            host = urlparse(url).hostname or url
            raise ViolacaoPolitica(f"domínio não permitido: {host}")

    def exigir_envio(self, ambiente_tarefa: str) -> None:
        """Envio (clicar em Salvar/Enviar) só para ambiente 'teste', salvo permissão explícita."""
        if ambiente_tarefa == "teste":
            return
        if ambiente_tarefa == "producao" and self._cfg.permitir_producao:
            return
        raise ViolacaoPolitica(f"envio bloqueado para ambiente '{ambiente_tarefa}'")

"""Carrega o arquivo de configuração (YAML). Sem segredos aqui."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

from agente_trilheo import caminhos

MODELO_PADRAO = "claude-haiku-5-5"


class ErroConfiguracao(Exception):
    pass


@dataclass(frozen=True)
class Configuracao:
    modelo_claude: str = MODELO_PADRAO
    pasta_monitorada: Path = Path(r"C:\Projetos\Trilheo\Modelos de formularios testes")
    pasta_erro: Path = Path(r"C:\Projetos\Trilheo\_erro")
    pasta_processados: Path = Path(r"C:\Projetos\Trilheo\_processados")
    pasta_playbooks: Path = field(default_factory=caminhos.pasta_playbooks_padrao)
    intervalo_varredura_s: float = 3.0
    estabilidade_s: float = 2.0
    mover_processados: bool = True
    tentativas: int = 2
    navegador_visivel: bool = True
    ambiente: str = "teste"
    permitir_producao: bool = False
    dominios_permitidos: tuple[str, ...] = ("trilheo.vercel.app",)
    nivel_log: str = "INFO"

    @classmethod
    def carregar(cls, caminho: Path | None = None) -> "Configuracao":
        caminho = caminho or caminhos.caminho_config_padrao()
        dados: dict[str, Any] = {}
        if caminho.exists():
            with caminho.open(encoding="utf-8") as arq:
                dados = yaml.safe_load(arq) or {}
        return cls.de_dicionario(dados)

    @classmethod
    def de_dicionario(cls, dados: dict[str, Any]) -> "Configuracao":
        pastas = dados.get("pastas", {}) or {}
        monitor = dados.get("monitor", {}) or {}
        execucao = dados.get("execucao", {}) or {}
        seguranca = dados.get("seguranca", {}) or {}
        logs = dados.get("logs", {}) or {}
        padrao = cls()

        def caminho(valor: Any, fallback: Path) -> Path:
            return Path(str(valor)) if valor else fallback

        dominios = seguranca.get("dominios_permitidos", list(padrao.dominios_permitidos))
        if not isinstance(dominios, list) or not all(isinstance(d, str) for d in dominios):
            raise ErroConfiguracao("seguranca.dominios_permitidos deve ser uma lista de textos")

        cfg = cls(
            modelo_claude=str(dados.get("modelo_claude", padrao.modelo_claude)),
            pasta_monitorada=caminho(pastas.get("monitorada"), padrao.pasta_monitorada),
            pasta_erro=caminho(pastas.get("erro"), padrao.pasta_erro),
            pasta_processados=caminho(pastas.get("processados"), padrao.pasta_processados),
            pasta_playbooks=caminho(pastas.get("playbooks"), padrao.pasta_playbooks),
            intervalo_varredura_s=float(monitor.get("intervalo_varredura_s", padrao.intervalo_varredura_s)),
            estabilidade_s=float(monitor.get("estabilidade_s", padrao.estabilidade_s)),
            mover_processados=bool(monitor.get("mover_processados", padrao.mover_processados)),
            tentativas=int(execucao.get("tentativas", padrao.tentativas)),
            navegador_visivel=bool(execucao.get("navegador_visivel", padrao.navegador_visivel)),
            ambiente=str(execucao.get("ambiente", padrao.ambiente)),
            permitir_producao=bool(execucao.get("permitir_producao", padrao.permitir_producao)),
            dominios_permitidos=tuple(d.lower() for d in dominios),
            nivel_log=str(logs.get("nivel", padrao.nivel_log)).upper(),
        )
        cfg.validar()
        return cfg

    def validar(self) -> None:
        if self.tentativas < 1:
            raise ErroConfiguracao("execucao.tentativas deve ser >= 1")
        if self.intervalo_varredura_s <= 0 or self.estabilidade_s < 0:
            raise ErroConfiguracao("intervalos do monitor inválidos")
        if self.ambiente not in ("teste", "producao"):
            raise ErroConfiguracao("execucao.ambiente deve ser 'teste' ou 'producao'")
        if not self.dominios_permitidos:
            raise ErroConfiguracao("seguranca.dominios_permitidos não pode ser vazio")

"""Configuração local do agente (%APPDATA%\\AgenteTrilheo\\agente.yaml).

Guarda: pastas de trabalho, intervalos, sistemas cadastrados (URL, perfil, usuário, ambiente)
e as telas de destino de cada tarefa. A senha NÃO fica aqui: está no Credential Manager.
Nenhuma URL de sistema existe no código ou no repositório.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import yaml

from agente_trilheo import caminhos

MODELO_PADRAO = "claude-haiku-5-5"
AMBIENTES = ("teste", "producao")


class ErroConfiguracao(Exception):
    pass


def validar_url(url: str) -> str:
    partes = urlparse(url or "")
    if partes.scheme not in ("http", "https") or not partes.hostname:
        raise ErroConfiguracao(f"URL inválida (use http:// ou https://): {url!r}")
    return url.strip()


@dataclass(frozen=True)
class SistemaConfig:
    """Um sistema web que o agente acessa. `perfil` aponta para o playbook que sabe operá-lo."""

    nome: str
    perfil: str
    url: str
    usuario: str = ""
    ambiente: str = "teste"

    @property
    def host(self) -> str:
        return (urlparse(self.url).hostname or "").lower()


@dataclass(frozen=True)
class TarefaConfig:
    """Onde uma tarefa roda: qual sistema cadastrado e qual tela (URL) do formulário."""

    nome: str
    sistema: str
    url: str


@dataclass(frozen=True)
class Configuracao:
    modelo_claude: str = MODELO_PADRAO
    pasta_monitorada: Path = Path(r"C:\Projetos\Trilheo\Modelos de formularios testes")
    pasta_erro: Path = Path(r"C:\Projetos\Trilheo\_erro")
    pasta_processados: Path = Path(r"C:\Projetos\Trilheo\_processados")
    pasta_playbooks: Path = field(default_factory=caminhos.pasta_playbooks_usuario)
    intervalo_varredura_s: float = 3.0
    estabilidade_s: float = 2.0
    mover_processados: bool = True
    tentativas: int = 2
    navegador_visivel: bool = True
    permitir_producao: bool = False
    dominios_extras: tuple[str, ...] = ()
    nivel_log: str = "INFO"
    sistemas: dict[str, SistemaConfig] = field(default_factory=dict)
    tarefas: dict[str, TarefaConfig] = field(default_factory=dict)
    caminho: Path | None = None

    @property
    def dominios_permitidos(self) -> tuple[str, ...]:
        """Allowlist = domínios dos sistemas cadastrados + extras explícitos. Nada fixo no código."""
        hosts = {s.host for s in self.sistemas.values() if s.host}
        hosts |= {d.lower() for d in self.dominios_extras}
        return tuple(sorted(hosts))

    # ------------------------------------------------------------ leitura
    @classmethod
    def carregar(cls, caminho: Path | None = None) -> "Configuracao":
        caminho = caminho or caminhos.caminho_config_padrao()
        dados: dict[str, Any] = {}
        if caminho.exists():
            with caminho.open(encoding="utf-8") as arq:
                dados = yaml.safe_load(arq) or {}
        cfg = cls.de_dicionario(dados, caminho)
        if cfg.pasta_playbooks == caminhos.pasta_playbooks_usuario():
            caminhos.semear_playbooks_usuario()
        return cfg

    @classmethod
    def de_dicionario(cls, dados: dict[str, Any], caminho: Path | None = None) -> "Configuracao":
        pastas = dados.get("pastas", {}) or {}
        monitor = dados.get("monitor", {}) or {}
        execucao = dados.get("execucao", {}) or {}
        seguranca = dados.get("seguranca", {}) or {}
        logs = dados.get("logs", {}) or {}
        padrao = cls()

        def caminho_de(valor: Any, fallback: Path) -> Path:
            return Path(str(valor)) if valor else fallback

        def _playbooks(valor: Any) -> Path:
            # Configurações antigas gravaram a pasta do programa (somente leitura): ignora-se esse valor.
            if not valor or Path(str(valor)) == caminhos.pasta_playbooks_padrao():
                return padrao.pasta_playbooks
            return Path(str(valor))

        extras = seguranca.get("dominios_extras", []) or []
        if not isinstance(extras, list) or not all(isinstance(d, str) for d in extras):
            raise ErroConfiguracao("seguranca.dominios_extras deve ser uma lista de textos")

        sistemas = {}
        for nome, s in (dados.get("sistemas") or {}).items():
            if not isinstance(s, dict) or not s.get("url"):
                raise ErroConfiguracao(f"sistema '{nome}': campo 'url' obrigatório")
            ambiente = str(s.get("ambiente", "teste"))
            if ambiente not in AMBIENTES:
                raise ErroConfiguracao(f"sistema '{nome}': ambiente deve ser teste ou producao")
            sistemas[str(nome)] = SistemaConfig(
                nome=str(nome),
                perfil=str(s.get("perfil", nome)),
                url=validar_url(str(s["url"])),
                usuario=str(s.get("usuario", "") or ""),
                ambiente=ambiente,
            )

        tarefas = {}
        for nome, t in (dados.get("tarefas") or {}).items():
            if not isinstance(t, dict) or not t.get("url") or not t.get("sistema"):
                raise ErroConfiguracao(f"tarefa '{nome}': informe 'sistema' e 'url' da tela")
            if t["sistema"] not in sistemas:
                raise ErroConfiguracao(f"tarefa '{nome}': sistema '{t['sistema']}' não cadastrado")
            tarefas[str(nome)] = TarefaConfig(nome=str(nome), sistema=str(t["sistema"]), url=validar_url(str(t["url"])))

        cfg = cls(
            modelo_claude=str(dados.get("modelo_claude", padrao.modelo_claude)),
            pasta_monitorada=caminho_de(pastas.get("monitorada"), padrao.pasta_monitorada),
            pasta_erro=caminho_de(pastas.get("erro"), padrao.pasta_erro),
            pasta_processados=caminho_de(pastas.get("processados"), padrao.pasta_processados),
            pasta_playbooks=_playbooks(pastas.get("playbooks")),
            intervalo_varredura_s=float(monitor.get("intervalo_varredura_s", padrao.intervalo_varredura_s)),
            estabilidade_s=float(monitor.get("estabilidade_s", padrao.estabilidade_s)),
            mover_processados=bool(monitor.get("mover_processados", padrao.mover_processados)),
            tentativas=int(execucao.get("tentativas", padrao.tentativas)),
            navegador_visivel=bool(execucao.get("navegador_visivel", padrao.navegador_visivel)),
            permitir_producao=bool(execucao.get("permitir_producao", padrao.permitir_producao)),
            dominios_extras=tuple(d.lower() for d in extras),
            nivel_log=str(logs.get("nivel", padrao.nivel_log)).upper(),
            sistemas=sistemas,
            tarefas=tarefas,
            caminho=caminho or caminhos.caminho_config_padrao(),
        )
        cfg.validar()
        return cfg

    def validar(self) -> None:
        if self.tentativas < 1:
            raise ErroConfiguracao("execucao.tentativas deve ser >= 1")
        if self.intervalo_varredura_s <= 0 or self.estabilidade_s < 0:
            raise ErroConfiguracao("intervalos do monitor inválidos")

    # ------------------------------------------------------------ escrita
    def _como_dicionario(self) -> dict[str, Any]:
        return {
            "modelo_claude": self.modelo_claude,
            "pastas": {
                "monitorada": str(self.pasta_monitorada),
                "erro": str(self.pasta_erro),
                "processados": str(self.pasta_processados),
                **({"playbooks": str(self.pasta_playbooks)} if self.pasta_playbooks != caminhos.pasta_playbooks_usuario() else {}),
            },
            "monitor": {
                "intervalo_varredura_s": self.intervalo_varredura_s,
                "estabilidade_s": self.estabilidade_s,
                "mover_processados": self.mover_processados,
            },
            "execucao": {
                "tentativas": self.tentativas,
                "navegador_visivel": self.navegador_visivel,
                "permitir_producao": self.permitir_producao,
            },
            "seguranca": {"dominios_extras": list(self.dominios_extras)},
            "logs": {"nivel": self.nivel_log},
            "sistemas": {
                s.nome: {"perfil": s.perfil, "url": s.url, "usuario": s.usuario, "ambiente": s.ambiente}
                for s in self.sistemas.values()
            },
            "tarefas": {t.nome: {"sistema": t.sistema, "url": t.url} for t in self.tarefas.values()},
        }

    def salvar(self) -> Path:
        destino = self.caminho or caminhos.caminho_config_padrao()
        destino.parent.mkdir(parents=True, exist_ok=True)
        with destino.open("w", encoding="utf-8") as arq:
            yaml.safe_dump(self._como_dicionario(), arq, allow_unicode=True, sort_keys=False)
        return destino

    def com_sistema(self, sistema: SistemaConfig) -> "Configuracao":
        novos = {**self.sistemas, sistema.nome: sistema}
        return replace(self, sistemas=novos)

    def sem_sistema(self, nome: str) -> "Configuracao":
        novos = {k: v for k, v in self.sistemas.items() if k != nome}
        tarefas = {k: v for k, v in self.tarefas.items() if v.sistema != nome}
        return replace(self, sistemas=novos, tarefas=tarefas)

    def com_tarefa(self, tarefa: TarefaConfig) -> "Configuracao":
        return replace(self, tarefas={**self.tarefas, tarefa.nome: tarefa})

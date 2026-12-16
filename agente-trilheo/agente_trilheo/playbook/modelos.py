"""Estruturas de dados de sistemas e tarefas (preenchidas a partir do YAML)."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

ACOES_VALIDAS = frozenset(
    {"navegar", "preencher", "clicar", "marcar", "selecionar", "anexar_arquivo", "aguardar", "verificar"}
)
TIPOS_ALVO = frozenset({"papel", "rotulo", "texto", "placeholder", "testid", "css", "xpath"})
TIPOS_VERIFICACAO = frozenset({"nenhuma", "texto", "visivel", "url_contem", "valor", "marcado"})
STATUS_CONFIRMADO = "confirmado"
STATUS_A_CONFIRMAR = "a_confirmar"
STATUS_VALIDOS = frozenset({STATUS_CONFIRMADO, STATUS_A_CONFIRMAR})


@dataclass(frozen=True)
class Alvo:
    """Seletor principal e alternativo. Cada um é um dict de um tipo: {papel: button, nome: Salvar}."""

    principal: dict[str, Any] | None
    alternativo: dict[str, Any] | None = None

    def candidatos(self) -> list[dict[str, Any]]:
        return [c for c in (self.principal, self.alternativo) if c]


@dataclass(frozen=True)
class Verificacao:
    tipo: str
    valor: str | None = None
    alvo: Alvo | None = None


@dataclass(frozen=True)
class Passo:
    id: str
    acao: str
    descricao: str | None
    status: str
    alvo: Alvo | None = None
    valor: Any = None
    url: str | None = None
    verificacao: Verificacao = Verificacao("nenhuma")
    para_cada: str | None = None  # ex.: "pdf.itens" -> repete o passo para cada item
    envio: bool = False  # passo que efetiva o envio (Salvar/Enviar); suprimido no modo testar


@dataclass(frozen=True)
class Perfil:
    """Como operar um tipo de sistema web: login e seletores. Nunca contém URL nem credencial."""

    nome: str
    login: dict[str, Any] | None
    seletores: dict[str, Any] = field(default_factory=dict)
    origem: Path | None = None


@dataclass(frozen=True)
class Tarefa:
    """Passos de uma tarefa. A URL da tela e o sistema são definidos na configuração local."""

    nome: str
    perfil: str
    modelo_documento: str
    padrao_nome: str
    status: str
    passos: tuple[Passo, ...]
    sucesso: Verificacao
    campos_obrigatorios: tuple[str, ...] = ()
    aprovado_em: str | None = None
    origem: Path | None = None

    @property
    def confirmada(self) -> bool:
        return self.status == STATUS_CONFIRMADO and all(p.status == STATUS_CONFIRMADO for p in self.passos)

    def passos_pendentes(self) -> list[str]:
        return [p.id for p in self.passos if p.status != STATUS_CONFIRMADO]

"""Contrato comum dos modelos de documento."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Protocol


class ErroExtracao(Exception):
    """PDF ilegível, sem texto ou fora do formato esperado."""


class ErroValidacao(Exception):
    """Campos obrigatórios ausentes ou inválidos. O formulário não deve ser enviado."""

    def __init__(self, faltando: list[str]) -> None:
        self.faltando = faltando
        super().__init__("campos obrigatórios ausentes: " + ", ".join(faltando))


class ModeloDocumento(Protocol):
    nome: str
    campos_obrigatorios: tuple[str, ...]

    def extrair(self, caminho: Path) -> Any: ...

    def validar(self, dados: Any) -> list[str]: ...

    def contexto(self, dados: Any) -> dict[str, Any]: ...

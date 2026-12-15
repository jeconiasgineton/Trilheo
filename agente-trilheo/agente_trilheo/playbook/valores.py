"""Resolve placeholders dos playbooks: {pdf.placa}, {pdf.itens[0].marcado}, {item.texto}, {segredo.trilheo.senha}."""

from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any

from agente_trilheo.playbook.modelos import Alvo, Verificacao

RE_TEMPLATE = re.compile(r"\{([^{}]+)\}")
RE_TOKEN = re.compile(r"[A-Za-z_][A-Za-z0-9_]*|\[\d+\]")


class ValorAusente(Exception):
    pass


def buscar_caminho(contexto: dict[str, Any], caminho: str) -> Any:
    atual: Any = contexto
    for token in RE_TOKEN.findall(caminho):
        if token.startswith("["):
            indice = int(token[1:-1])
            try:
                atual = atual[indice]
            except (IndexError, TypeError) as erro:
                raise ValorAusente(f"índice fora do alcance: {caminho}") from erro
        else:
            if not isinstance(atual, dict) or token not in atual:
                raise ValorAusente(f"campo ausente: {caminho}")
            atual = atual[token]
    if atual is None:
        raise ValorAusente(f"campo vazio: {caminho}")
    return atual


def resolver(valor: Any, contexto: dict[str, Any], segredos: Callable[[str], str] | None = None) -> Any:
    """Se o valor inteiro for um único placeholder, devolve o objeto original (bool, lista...).
    Caso contrário, devolve texto com os placeholders substituídos."""
    if not isinstance(valor, str):
        return valor

    def buscar(caminho: str) -> Any:
        if caminho.startswith("segredo."):
            if segredos is None:
                raise ValorAusente("segredos não disponíveis neste contexto")
            return segredos(caminho[len("segredo."):])
        return buscar_caminho(contexto, caminho)

    unico = RE_TEMPLATE.fullmatch(valor.strip())
    if unico:
        return buscar(unico.group(1).strip())
    return RE_TEMPLATE.sub(lambda m: str(buscar(m.group(1).strip())), valor)


def resolver_texto(valor: str | None, contexto: dict[str, Any], segredos: Callable[[str], str] | None = None) -> str | None:
    if valor is None:
        return None
    return str(resolver(valor, contexto, segredos))


def resolver_alvo(alvo: Alvo | None, contexto: dict[str, Any]) -> Alvo | None:
    if alvo is None:
        return None

    def res(d: dict[str, Any] | None) -> dict[str, Any] | None:
        if d is None:
            return None
        return {k: (resolver(v, contexto) if isinstance(v, str) else v) for k, v in d.items()}

    return Alvo(principal=res(alvo.principal), alternativo=res(alvo.alternativo))


def resolver_verificacao(verificacao: Verificacao, contexto: dict[str, Any], segredos=None) -> Verificacao:
    return Verificacao(
        tipo=verificacao.tipo,
        valor=resolver_texto(verificacao.valor, contexto, segredos),
        alvo=resolver_alvo(verificacao.alvo, contexto),
    )

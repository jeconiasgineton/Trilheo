"""Mascara dados sensíveis (CPF, CNH, segredos) antes de qualquer gravação em log."""

from __future__ import annotations

import logging
import re

_CPF = re.compile(r"\b(\d{3})\.?(\d{3})\.?(\d{3})-?(\d{2})\b")
_CNH = re.compile(r"\b\d{11}\b")
_SEGREDOS: set[str] = set()


def registrar_segredo(valor: str | None) -> None:
    """Qualquer ocorrência deste valor em logs vira ***. Valores muito curtos são ignorados."""
    if valor and len(valor) >= 6:
        _SEGREDOS.add(valor)


def mascarar_nome(nome: str) -> str:
    """'Maria da Silva' -> 'Maria d. S.' (mantém o suficiente para conferir, sem o nome completo)."""
    partes = nome.split()
    if not partes:
        return ""
    if len(partes) == 1:
        return partes[0][:1] + "***"
    return partes[0] + " " + " ".join(p[0] + "." for p in partes[1:])


def mascarar_texto(texto: str) -> str:
    texto = _CPF.sub(lambda m: "***.***.***-" + m.group(4), texto)
    texto = _CNH.sub(lambda m: "*" * 9 + m.group(0)[-2:], texto)
    for segredo in _SEGREDOS:
        texto = texto.replace(segredo, "***")
    return texto


class FiltroMascara(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = mascarar_texto(record.getMessage())
        record.args = ()
        return True

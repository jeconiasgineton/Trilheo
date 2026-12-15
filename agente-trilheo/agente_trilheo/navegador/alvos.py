"""Localiza elementos com seletores estáveis. Tenta o principal e depois o alternativo.

Se o seletor achar mais de um elemento visível, para: é melhor falhar do que preencher o campo errado.
"""

from __future__ import annotations

import time
from typing import Any

from playwright.async_api import Locator, Page

from agente_trilheo.playbook.modelos import Alvo


class AlvoNaoEncontrado(Exception):
    pass


class AlvoAmbiguo(Exception):
    pass


def localizar(pagina: Page, cand: dict[str, Any]) -> Locator:
    if "papel" in cand:
        return pagina.get_by_role(cand["papel"], name=cand.get("nome"), exact=bool(cand.get("exato", False)))
    if "rotulo" in cand:
        return pagina.get_by_label(cand["rotulo"], exact=bool(cand.get("exato", False)))
    if "texto" in cand:
        return pagina.get_by_text(cand["texto"], exact=bool(cand.get("exato", False)))
    if "placeholder" in cand:
        return pagina.get_by_placeholder(cand["placeholder"])
    if "testid" in cand:
        return pagina.get_by_test_id(cand["testid"])
    if "css" in cand:
        return pagina.locator(cand["css"])
    if "xpath" in cand:
        return pagina.locator("xpath=" + cand["xpath"])
    raise AlvoNaoEncontrado(f"seletor sem tipo conhecido: {list(cand)}")


async def localizar_alvo(
    pagina: Page,
    alvo: Alvo,
    timeout_ms: int = 10_000,
    visivel: bool = True,
) -> tuple[Locator, dict[str, Any]]:
    """Devolve (locator, seletor usado). Repete até o timeout, testando principal e alternativo."""
    fim = time.monotonic() + timeout_ms / 1000
    candidatos = alvo.candidatos()
    while True:
        for cand in candidatos:
            loc = localizar(pagina, cand)
            if visivel:
                loc = loc.filter(visible=True)
            total = await loc.count()
            if total == 1:
                return loc, cand
            if total > 1:
                raise AlvoAmbiguo(f"seletor encontrou {total} elementos: {cand}")
        if time.monotonic() >= fim:
            raise AlvoNaoEncontrado(f"nenhum seletor encontrou elemento: {[str(c) for c in candidatos]}")
        await pagina.wait_for_timeout(250)

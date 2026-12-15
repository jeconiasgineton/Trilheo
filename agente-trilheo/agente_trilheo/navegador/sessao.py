"""Sessão do navegador. Toda requisição HTTP(S) passa pela allowlist da política."""

from __future__ import annotations

import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import Browser, BrowserContext, Page, Route
from playwright.async_api import Request, async_playwright

from agente_trilheo.politica import Politica

log = logging.getLogger("agente_trilheo.navegador")

ESQUEMAS_LOCAIS = ("about", "data", "blob")


class ErroNavegador(Exception):
    pass


def _caminho_chromium() -> str | None:
    """Permite apontar para um Chromium específico (ex.: o empacotado no instalador)."""
    return os.environ.get("AGENTE_CHROMIUM_PATH") or None


@asynccontextmanager
async def abrir_sessao(
    politica: Politica,
    visivel: bool = True,
    pasta_gravacao: Path | None = None,
) -> AsyncIterator[tuple[BrowserContext, Page]]:
    try:
        pw = await async_playwright().start()
    except Exception as erro:  # pragma: no cover - depende do ambiente
        raise ErroNavegador(f"Playwright não iniciou: {erro}") from erro

    navegador: Browser | None = None
    contexto: BrowserContext | None = None
    try:
        try:
            navegador = await pw.chromium.launch(
                headless=not visivel,
                executable_path=_caminho_chromium(),
                args=["--disable-features=Translate"],
            )
        except Exception as erro:
            raise ErroNavegador(
                "Chromium não encontrado. Rode `python -m playwright install chromium` "
                f"ou configure AGENTE_CHROMIUM_PATH ({erro.__class__.__name__})"
            ) from erro

        async def filtrar(rota: Route, requisicao: Request) -> None:
            url = requisicao.url
            esquema = urlparse(url).scheme
            if esquema in ESQUEMAS_LOCAIS:
                await rota.continue_()
                return
            if politica.dominio_permitido(url):
                await rota.continue_()
            else:
                host = urlparse(url).hostname
                log.warning("requisição bloqueada pela allowlist: %s", host)
                await rota.abort("blockedbyclient")

        contexto = await navegador.new_context(accept_downloads=False, locale="pt-BR")
        await contexto.route("**/*", filtrar)
        pagina = await contexto.new_page()
        yield contexto, pagina
    finally:
        if contexto is not None:
            await contexto.close()
        if navegador is not None:
            await navegador.close()
        await pw.stop()

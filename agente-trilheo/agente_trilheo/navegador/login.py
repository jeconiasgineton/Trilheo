"""Login no sistema usando os seletores e segredos definidos no playbook do sistema."""

from __future__ import annotations

import logging
from collections.abc import Callable
from urllib.parse import urlparse

from playwright.async_api import Page
from playwright.async_api import TimeoutError as PlaywrightTimeout

from agente_trilheo.navegador.alvos import AlvoNaoEncontrado, localizar_alvo
from agente_trilheo.playbook.carregador import alvo_de_dados
from agente_trilheo.playbook.modelos import Sistema

log = logging.getLogger("agente_trilheo.login")


class FalhaLogin(Exception):
    pass


async def garantir_login(
    pagina: Page,
    sistema: Sistema,
    obter_segredo: Callable[[str], str],
    timeout_ms: int = 5_000,
) -> bool:
    """Se o formulário de login aparecer, preenche com as credenciais do Credential Manager.
    Devolve True se fez login, False se a sessão já estava autenticada."""
    cfg = sistema.login
    if not cfg:
        return False
    try:
        campo_usuario, _ = await localizar_alvo(
            pagina, alvo_de_dados(cfg["usuario"], sistema.nome, "login.usuario"), timeout_ms=timeout_ms
        )
    except AlvoNaoEncontrado:
        return False

    log.info("sessão sem login: preenchendo credenciais do sistema %s", sistema.nome)
    nomes = cfg.get("segredos", {})
    await campo_usuario.fill(obter_segredo(nomes.get("usuario", "trilheo.usuario")))
    campo_senha, _ = await localizar_alvo(pagina, alvo_de_dados(cfg["senha"], sistema.nome, "login.senha"))
    await campo_senha.fill(obter_segredo(nomes.get("senha", "trilheo.senha")))
    botao, _ = await localizar_alvo(pagina, alvo_de_dados(cfg["entrar"], sistema.nome, "login.entrar"))
    await botao.click()

    url_login = urlparse(cfg.get("url", "")).path
    if url_login:
        try:
            await pagina.wait_for_url(lambda u: urlparse(u).path != url_login, timeout=timeout_ms * 2)
        except PlaywrightTimeout as erro:
            raise FalhaLogin("login não concluído: a página de login continuou aberta (credenciais ou seletores)") from erro
    await pagina.wait_for_load_state("domcontentloaded")
    log.info("login realizado")
    return True

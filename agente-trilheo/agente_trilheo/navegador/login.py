"""Login usando os seletores do perfil. Credenciais vêm da configuração do sistema
(usuário no agente.yaml, senha no Credential Manager). Nada de URL fixa aqui."""

from __future__ import annotations

import logging
from collections.abc import Callable

from playwright.async_api import Page
from playwright.async_api import TimeoutError as PlaywrightTimeout

from agente_trilheo.navegador.alvos import AlvoNaoEncontrado, localizar_alvo
from agente_trilheo.playbook.carregador import alvo_de_dados
from agente_trilheo.playbook.modelos import Perfil

log = logging.getLogger("agente_trilheo.login")


class FalhaLogin(Exception):
    pass


async def garantir_login(
    pagina: Page,
    perfil: Perfil,
    obter_segredo: Callable[[str], str],
    timeout_ms: int = 5_000,
) -> bool:
    """Se o formulário de login estiver na tela, preenche e envia.
    Sucesso = o campo de usuário deixa de aparecer. Devolve True se logou, False se já estava logado."""
    cfg = perfil.login
    if not cfg:
        return False
    try:
        campo_usuario, _ = await localizar_alvo(
            pagina, alvo_de_dados(cfg["usuario"], perfil.nome, "login.usuario"), timeout_ms=timeout_ms
        )
    except AlvoNaoEncontrado:
        return False

    log.info("sessão sem login: preenchendo credenciais do sistema")
    await campo_usuario.fill(obter_segredo("usuario"))
    campo_senha, _ = await localizar_alvo(pagina, alvo_de_dados(cfg["senha"], perfil.nome, "login.senha"))
    await campo_senha.fill(obter_segredo("senha"))
    botao, _ = await localizar_alvo(pagina, alvo_de_dados(cfg["entrar"], perfil.nome, "login.entrar"))
    await botao.click()

    try:
        await campo_usuario.first.wait_for(state="hidden", timeout=timeout_ms * 2)
    except PlaywrightTimeout as erro:
        raise FalhaLogin("login não concluído: o formulário de login continuou na tela (credenciais ou seletores)") from erro
    await pagina.wait_for_load_state("domcontentloaded")
    log.info("login realizado")
    return True

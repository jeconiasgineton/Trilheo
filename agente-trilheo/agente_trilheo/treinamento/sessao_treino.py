"""Sessão de gravação: abre o Chromium visível, registra o que o usuário faz e encerra com Enter no terminal."""

from __future__ import annotations

import asyncio
from collections.abc import Callable

from agente_trilheo.navegador.gravador import EventoGravado, Gravador
from agente_trilheo.navegador.sessao import abrir_sessao
from agente_trilheo.politica import Politica

INSTRUCOES = """
=== Gravação iniciada ===
Faça no navegador exatamente o que deve ser feito no checklist, na ordem certa:
  - preencher campos, marcar itens, selecionar opções, anexar arquivo (Escolher arquivo) e salvar.
  - para a senha, digite normalmente: o agente NÃO guarda o valor digitado.
Quando terminar, volte a este terminal e pressione Enter para encerrar a gravação.
"""


async def gravar_sessao(
    politica: Politica,
    url_inicial: str,
    visivel: bool = True,
    entrada: Callable[[str], str] = input,
) -> list[EventoGravado]:
    politica.exigir_dominio(url_inicial)
    print(INSTRUCOES)
    async with abrir_sessao(politica, visivel=visivel) as (contexto, pagina):
        gravador = Gravador()
        await gravador.iniciar(contexto, pagina)
        await pagina.goto(url_inicial, wait_until="domcontentloaded")
        await asyncio.to_thread(entrada, "Pressione Enter para encerrar a gravação... ")
        gravador.parar()
        return list(gravador.eventos)

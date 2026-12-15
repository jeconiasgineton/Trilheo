"""Ponte para o Claude Agent SDK. Usada para interpretar instruções em linguagem natural
(treinamento) e, no futuro, para recuperação de passos que falharem."""

from __future__ import annotations

import logging
import os

from claude_agent_sdk import AssistantMessage, ClaudeAgentOptions, TextBlock, query

from agente_trilheo import segredos

log = logging.getLogger("agente_trilheo.agente")


class ChaveAusente(Exception):
    pass


async def consultar(prompt: str, sistema: str, modelo: str) -> str:
    """Uma consulta sem ferramentas: o modelo só devolve texto. Não executa nada no computador."""
    if not os.environ.get("ANTHROPIC_API_KEY") and not segredos.chave_anthropic():
        raise ChaveAusente("chave da Anthropic não configurada (rode `agente configurar`)")
    opcoes = ClaudeAgentOptions(
        model=modelo,
        system_prompt=sistema,
        max_turns=1,
        allowed_tools=[],
        permission_mode="default",
    )
    partes: list[str] = []
    async for mensagem in query(prompt=prompt, options=opcoes):
        if isinstance(mensagem, AssistantMessage):
            for bloco in mensagem.content:
                if isinstance(bloco, TextBlock):
                    partes.append(bloco.text)
    log.info("consulta ao modelo %s concluída", modelo)
    return "".join(partes)

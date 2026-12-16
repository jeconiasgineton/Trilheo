"""Complementa a gravação com uma descrição em linguagem natural.

O Claude recebe os passos gravados e a descrição do usuário e devolve a sequência ordenada de passos
no mesmo formato do playbook. A saída é validada antes de ser aceita; se for inválida, o rascunho
fica só com a gravação e a descrição é preservada como nota."""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from agente_trilheo.agente import sdk

log = logging.getLogger("agente_trilheo.treinamento")

SISTEMA = """Você organiza passos de automação de navegador para um playbook YAML.
Responda SOMENTE com um array JSON de passos, sem texto fora do JSON.
Cada passo: {"id", "acao" (navegar|preencher|clicar|marcar|selecionar|anexar_arquivo|aguardar|verificar),
"descricao", "status": "a_confirmar", "alvo": {"principal": {...}, "alternativo": {...}} | null,
"valor": texto ou booleano ou null, "url": texto ou null, "verificacao": {"tipo": "nenhuma"}}.
Seletores aceitos em alvo: {"testid"}, {"papel", "nome"}, {"rotulo"}, {"texto"}, {"placeholder"}, {"css"}.
Valores de PDF usam placeholders: {pdf.placa}, {pdf.motorista}, {pdf.data}, {pdf.situacao}, {pdf.caminho}.
Use {tarefa.url} para a tela alvo (nunca URL literal). Para itens do checklist use "para_cada": "pdf.itens" com alvo.nome "{item.texto}" e valor "{item.marcado}".
NUNCA invente seletores que não aparecem nos passos gravados: se faltar um seletor, mantenha alvo null e status a_confirmar.
NUNCA escreva senhas: use {segredo.senha}."""


class RespostaInvalida(Exception):
    pass


def _extrair_json(texto: str) -> list[dict[str, Any]]:
    bloco = re.search(r"\[.*\]", texto, re.S)
    if not bloco:
        raise RespostaInvalida("resposta sem array JSON")
    try:
        dados = json.loads(bloco.group(0))
    except json.JSONDecodeError as erro:
        raise RespostaInvalida(f"JSON inválido: {erro.msg}") from erro
    if not isinstance(dados, list) or not all(isinstance(p, dict) for p in dados):
        raise RespostaInvalida("o JSON deve ser uma lista de objetos")
    return dados


async def planejar(
    descricao: str,
    passos_gravados: list[dict[str, Any]],
    modelo: str,
) -> list[dict[str, Any]]:
    prompt = (
        "Descrição do usuário (ordem e intenção da tarefa):\n"
        f"{descricao}\n\nPassos gravados (use-os como fonte dos seletores):\n"
        f"{json.dumps(passos_gravados, ensure_ascii=False, indent=2)}"
    )
    texto = await sdk.consultar(prompt, SISTEMA, modelo)
    passos = _extrair_json(texto)
    for passo in passos:
        passo["status"] = "a_confirmar"
        passo.setdefault("verificacao", {"tipo": "nenhuma"})
    return passos

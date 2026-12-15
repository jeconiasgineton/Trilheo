"""Grava o rascunho da tarefa em YAML e reconhece a confirmação do usuário."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from agente_trilheo.playbook.carregador import ErroPlaybook, carregar_tarefa
from agente_trilheo.playbook.modelos import Sistema


def montar_tarefa(
    nome: str,
    sistema: str,
    passos: list[dict[str, Any]],
    *,
    modelo_documento: str,
    destino_url: str,
    ambiente: str = "teste",
    padrao_nome: str = "*.pdf",
    campos_obrigatorios: list[str] | None = None,
    descricao: str | None = None,
) -> dict[str, Any]:
    dados: dict[str, Any] = {
        "tarefa": nome,
        "sistema": sistema,
        "status": "rascunho",
        "aprovado_em": None,
        "gatilho": {"padrao_nome": padrao_nome},
        "modelo_documento": modelo_documento,
        "campos_obrigatorios": campos_obrigatorios or ["motorista", "placa", "data", "situacao", "itens"],
        "destino": {"url": destino_url, "ambiente": ambiente},
        "sucesso": {"tipo": "nenhuma", "descricao": "a confirmar: mensagem ou registro que comprova o envio"},
        "passos": passos,
    }
    if descricao:
        dados["descricao_treinamento"] = descricao
    return dados


def escrever_rascunho(caminho: Path, dados: dict[str, Any]) -> Path:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    with caminho.open("w", encoding="utf-8") as arq:
        yaml.safe_dump(dados, arq, allow_unicode=True, sort_keys=False, width=110)
    return caminho


def caminho_rascunho(pasta_tarefas: Path, nome: str) -> Path:
    return pasta_tarefas / f"{nome}.rascunho.yaml"


def caminho_final(pasta_tarefas: Path, nome: str) -> Path:
    return pasta_tarefas / f"{nome}.yaml"


def validar_rascunho(caminho: Path, sistemas: dict[str, Sistema]):
    """Valida o rascunho com as mesmas regras da execução (sem exigir confirmação)."""
    return carregar_tarefa(caminho, sistemas)


def promover(rascunho: Path, sistemas: dict[str, Sistema]) -> Path:
    """Confirmação: só aceita se TODOS os passos estiverem com status 'confirmado'.
    Grava <nome>.yaml (tarefa executável). O rascunho é mantido como registro do treinamento."""
    from datetime import datetime

    tarefa = carregar_tarefa(rascunho, sistemas)
    pendentes = tarefa.passos_pendentes()
    if pendentes:
        raise ErroPlaybook("passos ainda a confirmar: " + ", ".join(pendentes))
    with rascunho.open(encoding="utf-8") as arq:
        dados = yaml.safe_load(arq)
    dados["status"] = "confirmado"
    dados["aprovado_em"] = datetime.now().isoformat(timespec="seconds")
    final = caminho_final(rascunho.parent, tarefa.nome)
    with final.open("w", encoding="utf-8") as arq:
        yaml.safe_dump(dados, arq, allow_unicode=True, sort_keys=False, width=110)
    return final


__all__ = [
    "ErroPlaybook",
    "caminho_final",
    "caminho_rascunho",
    "escrever_rascunho",
    "montar_tarefa",
    "promover",
    "validar_rascunho",
]

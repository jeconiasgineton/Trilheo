"""Segredos ficam no Windows Credential Manager (biblioteca keyring).

A chave da Anthropic também aceita a variável de ambiente ANTHROPIC_API_KEY.
Nenhum valor é impresso ou gravado em log.
"""

from __future__ import annotations

import logging
import os

import keyring
from keyring.errors import KeyringError

from agente_trilheo.mascaramento import registrar_segredo

log = logging.getLogger("agente_trilheo.segredos")

SERVICO = "AgenteTrilheo"
CHAVE_TRILHEO_USUARIO = "trilheo.usuario"
CHAVE_TRILHEO_SENHA = "trilheo.senha"
CHAVE_ANTHROPIC = "anthropic.api_key"


class SegredoAusente(Exception):
    pass


def obter(nome: str) -> str | None:
    try:
        return keyring.get_password(SERVICO, nome)
    except KeyringError:
        # Sem backend de Credential Manager (ex.: Linux sem serviço de chaveiro): trata como ausente.
        log.warning("Credential Manager indisponível neste ambiente; segredo '%s' não lido", nome)
        return None


def gravar(nome: str, valor: str) -> None:
    keyring.set_password(SERVICO, nome, valor)
    registrar_segredo(valor)


def chave_anthropic() -> str | None:
    """Variável de ambiente tem prioridade; depois o Credential Manager."""
    chave = os.environ.get("ANTHROPIC_API_KEY") or obter(CHAVE_ANTHROPIC)
    if chave:
        registrar_segredo(chave)
        os.environ.setdefault("ANTHROPIC_API_KEY", chave)
    return chave


def credenciais_trilheo() -> tuple[str, str]:
    usuario = obter(CHAVE_TRILHEO_USUARIO)
    senha = obter(CHAVE_TRILHEO_SENHA)
    if not usuario or not senha:
        raise SegredoAusente("credenciais do Trilheo não configuradas: rode `agente configurar`")
    registrar_segredo(senha)
    return usuario, senha


def valor_segredo(nome: str) -> str:
    """Resolve referências do tipo {segredo.trilheo.senha} usadas nos playbooks."""
    mapa = {"trilheo.usuario": CHAVE_TRILHEO_USUARIO, "trilheo.senha": CHAVE_TRILHEO_SENHA}
    if nome not in mapa:
        raise SegredoAusente(f"segredo desconhecido no playbook: {nome}")
    valor = obter(mapa[nome])
    if not valor:
        raise SegredoAusente(f"segredo '{nome}' não configurado")
    registrar_segredo(valor)
    return valor

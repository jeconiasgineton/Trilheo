"""Segredos no Windows Credential Manager (biblioteca keyring).

- Senha de cada sistema: chave 'sistema:<nome>:senha'. O usuário fica no agente.yaml.
- Chave da API Anthropic: variável ANTHROPIC_API_KEY ou 'anthropic.api_key'.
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
CHAVE_ANTHROPIC = "anthropic.api_key"


class SegredoAusente(Exception):
    pass


def _obter(nome: str) -> str | None:
    try:
        return keyring.get_password(SERVICO, nome)
    except KeyringError:
        # Sem backend de Credential Manager (ex.: Linux sem chaveiro): trata como ausente.
        log.warning("Credential Manager indisponível neste ambiente; segredo não lido")
        return None


def _gravar(nome: str, valor: str) -> None:
    keyring.set_password(SERVICO, nome, valor)
    registrar_segredo(valor)


def _remover(nome: str) -> None:
    try:
        keyring.delete_password(SERVICO, nome)
    except KeyringError:
        pass  # já não existia


def chave_senha_sistema(nome_sistema: str) -> str:
    return f"sistema:{nome_sistema}:senha"


def gravar_senha_sistema(nome_sistema: str, senha: str) -> None:
    _gravar(chave_senha_sistema(nome_sistema), senha)


def remover_senha_sistema(nome_sistema: str) -> None:
    _remover(chave_senha_sistema(nome_sistema))


def senha_sistema(nome_sistema: str) -> str:
    valor = _obter(chave_senha_sistema(nome_sistema))
    if not valor:
        raise SegredoAusente(f"senha do sistema '{nome_sistema}' não configurada: rode `agente sistemas senha`")
    registrar_segredo(valor)
    return valor


def valor_segredo(nome_sistema: str, campo: str, usuario: str) -> str:
    """Resolve {segredo.usuario} e {segredo.senha} para o sistema em execução."""
    if campo == "usuario":
        if not usuario:
            raise SegredoAusente(f"usuário do sistema '{nome_sistema}' não configurado")
        return usuario
    if campo == "senha":
        return senha_sistema(nome_sistema)
    raise SegredoAusente(f"segredo desconhecido no playbook: {campo}")


def gravar_chave_anthropic(chave: str) -> None:
    _gravar(CHAVE_ANTHROPIC, chave)


def chave_anthropic() -> str | None:
    """Variável de ambiente tem prioridade; depois o Credential Manager."""
    chave = os.environ.get("ANTHROPIC_API_KEY") or _obter(CHAVE_ANTHROPIC)
    if chave:
        registrar_segredo(chave)
        os.environ.setdefault("ANTHROPIC_API_KEY", chave)
    return chave

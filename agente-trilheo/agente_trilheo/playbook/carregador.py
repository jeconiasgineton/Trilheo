"""Lê, valida e grava perfis (perfis/*.yaml) e tarefas (tarefas/*.yaml).

Regra: perfis e tarefas do repositório NÃO podem conter URL. URLs e credenciais vêm da
configuração local (agente.yaml). Isso permite usar o mesmo playbook em vários sistemas.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import yaml

from agente_trilheo.playbook.modelos import (
    ACOES_VALIDAS,
    STATUS_A_CONFIRMAR,
    STATUS_CONFIRMADO,
    STATUS_VALIDOS,
    TIPOS_ALVO,
    TIPOS_VERIFICACAO,
    Alvo,
    Passo,
    Perfil,
    Tarefa,
    Verificacao,
)

CHAVES_PROIBIDAS_COM_URL = ("url_base", "url", "destino", "dominios")


class ErroPlaybook(Exception):
    pass


def _ler_yaml(caminho: Path) -> dict[str, Any]:
    try:
        with caminho.open(encoding="utf-8") as arq:
            dados = yaml.safe_load(arq)
    except (OSError, yaml.YAMLError) as erro:
        raise ErroPlaybook(f"{caminho.name}: não foi possível ler o YAML ({erro})") from erro
    if not isinstance(dados, dict):
        raise ErroPlaybook(f"{caminho.name}: o arquivo deve conter um mapa YAML")
    return dados


def _exigir(dados: dict[str, Any], chave: str, arquivo: str, tipo: type | tuple = str) -> Any:
    if chave not in dados or dados[chave] in (None, ""):
        raise ErroPlaybook(f"{arquivo}: campo obrigatório ausente: {chave}")
    if not isinstance(dados[chave], tipo):
        raise ErroPlaybook(f"{arquivo}: campo '{chave}' com tipo inválido")
    return dados[chave]


def _sem_url(dados: dict[str, Any], arquivo: str) -> None:
    """Perfil e tarefa do repositório não carregam URL nem domínio: isso é configuração local."""
    for chave in CHAVES_PROIBIDAS_COM_URL:
        if chave in dados:
            raise ErroPlaybook(f"{arquivo}: '{chave}' não é permitido no playbook (URLs ficam no agente.yaml)")
    for valor in _textos(dados):
        if valor.lower().startswith(("http://", "https://")):
            raise ErroPlaybook(f"{arquivo}: URL literal encontrada ({urlparse(valor).hostname}); use {{tarefa.url}}")


def _textos(obj: Any):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for v in obj.values():
            yield from _textos(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _textos(v)


def _validar_alvo_dict(alvo: Any, arquivo: str, onde: str) -> dict[str, Any] | None:
    if alvo is None:
        return None
    if not isinstance(alvo, dict):
        raise ErroPlaybook(f"{arquivo}: {onde} deve ser um mapa")
    tipos = [k for k in alvo if k in TIPOS_ALVO]
    if len(tipos) != 1:
        raise ErroPlaybook(f"{arquivo}: {onde} deve ter exatamente um tipo de seletor {sorted(TIPOS_ALVO)}")
    return alvo


def alvo_de_dados(dados: Any, arquivo: str = "playbook", onde: str = "alvo") -> Alvo | None:
    """Converte um mapa {principal, alternativo} em Alvo validado."""
    if dados is None:
        return None
    if not isinstance(dados, dict):
        raise ErroPlaybook(f"{arquivo}: {onde} deve ser um mapa com principal/alternativo")
    principal = _validar_alvo_dict(dados.get("principal"), arquivo, f"{onde}.principal")
    alternativo = _validar_alvo_dict(dados.get("alternativo"), arquivo, f"{onde}.alternativo")
    if principal is None and alternativo is None:
        raise ErroPlaybook(f"{arquivo}: {onde} sem seletor")
    return Alvo(principal=principal, alternativo=alternativo)


def _verificacao(dados: Any, arquivo: str, onde: str) -> Verificacao:
    if dados is None:
        raise ErroPlaybook(f"{arquivo}: {onde} sem verificação (use tipo: nenhuma se não houver)")
    if not isinstance(dados, dict) or "tipo" not in dados:
        raise ErroPlaybook(f"{arquivo}: {onde}.tipo é obrigatório")
    tipo = dados["tipo"]
    if tipo not in TIPOS_VERIFICACAO:
        raise ErroPlaybook(f"{arquivo}: {onde} tipo desconhecido '{tipo}'")
    valor = dados.get("valor")
    if tipo in ("texto", "url_contem", "valor") and not valor:
        raise ErroPlaybook(f"{arquivo}: {onde} tipo '{tipo}' exige 'valor'")
    alvo = alvo_de_dados(dados.get("alvo"), arquivo, f"{onde}.alvo")
    if tipo in ("visivel", "valor", "marcado") and alvo is None:
        raise ErroPlaybook(f"{arquivo}: {onde} tipo '{tipo}' exige 'alvo'")
    return Verificacao(tipo=tipo, valor=None if valor is None else str(valor), alvo=alvo)


def carregar_perfil(caminho: Path) -> Perfil:
    nome_arq = caminho.name
    dados = _ler_yaml(caminho)
    _sem_url(dados, nome_arq)
    nome = _exigir(dados, "perfil", nome_arq)
    login = dados.get("login")
    if login is not None:
        if not isinstance(login, dict) or "usuario" not in login or "senha" not in login:
            raise ErroPlaybook(f"{nome_arq}: login precisa de 'usuario' e 'senha' (seletores)")
        if login.get("status", STATUS_A_CONFIRMAR) not in STATUS_VALIDOS:
            raise ErroPlaybook(f"{nome_arq}: login.status inválido")
    return Perfil(nome=nome, login=login, seletores=dados.get("seletores") or {}, origem=caminho)


def _passo(dados: Any, arquivo: str, indice: int) -> Passo:
    if not isinstance(dados, dict):
        raise ErroPlaybook(f"{arquivo}: passo {indice + 1} deve ser um mapa")
    pid = str(dados.get("id") or f"passo_{indice + 1}")
    onde = f"passo '{pid}'"
    acao = dados.get("acao")
    if acao not in ACOES_VALIDAS:
        raise ErroPlaybook(f"{arquivo}: {onde} ação inválida '{acao}' (válidas: {sorted(ACOES_VALIDAS)})")
    status = dados.get("status", STATUS_A_CONFIRMAR)
    if status not in STATUS_VALIDOS:
        raise ErroPlaybook(f"{arquivo}: {onde} status inválido '{status}'")

    alvo = alvo_de_dados(dados.get("alvo"), arquivo, onde + ".alvo")
    if acao in ("preencher", "clicar", "marcar", "selecionar", "anexar_arquivo") and alvo is None:
        raise ErroPlaybook(f"{arquivo}: {onde} ação '{acao}' exige alvo")
    if acao in ("preencher", "marcar", "selecionar", "anexar_arquivo") and dados.get("valor") is None:
        raise ErroPlaybook(f"{arquivo}: {onde} ação '{acao}' exige valor")

    url = dados.get("url")
    if acao == "navegar" and not url:
        raise ErroPlaybook(f"{arquivo}: {onde} ação 'navegar' exige url (ex.: '{{tarefa.url}}')")

    para_cada = dados.get("para_cada")
    if para_cada is not None and (not isinstance(para_cada, str) or not para_cada.startswith("pdf.")):
        raise ErroPlaybook(f"{arquivo}: {onde} para_cada deve apontar para uma lista do PDF (ex.: pdf.itens)")

    return Passo(
        id=pid,
        acao=acao,
        descricao=dados.get("descricao"),
        status=status,
        alvo=alvo,
        valor=dados.get("valor"),
        url=url,
        verificacao=_verificacao(dados.get("verificacao"), arquivo, onde + ".verificacao"),
        para_cada=para_cada,
        envio=bool(dados.get("envio", False)),
    )


def carregar_tarefa(caminho: Path, perfis: dict[str, Perfil] | None = None) -> Tarefa:
    nome_arq = caminho.name
    dados = _ler_yaml(caminho)
    _sem_url(dados, nome_arq)
    nome = _exigir(dados, "tarefa", nome_arq)
    perfil = _exigir(dados, "perfil", nome_arq)
    if perfis is not None and perfil not in perfis:
        raise ErroPlaybook(f"{nome_arq}: perfil '{perfil}' não encontrado em perfis/")

    status = dados.get("status", "rascunho")
    if status not in ("rascunho", STATUS_CONFIRMADO):
        raise ErroPlaybook(f"{nome_arq}: status deve ser 'rascunho' ou 'confirmado'")

    gatilho = dados.get("gatilho") or {}
    modelo = _exigir(dados, "modelo_documento", nome_arq)
    passos_brutos = _exigir(dados, "passos", nome_arq, list)
    passos = tuple(_passo(p, nome_arq, i) for i, p in enumerate(passos_brutos))
    ids = [p.id for p in passos]
    duplicados = {i for i in ids if ids.count(i) > 1}
    if duplicados:
        raise ErroPlaybook(f"{nome_arq}: ids de passo repetidos: {sorted(duplicados)}")

    sucesso = _verificacao(dados.get("sucesso") or {"tipo": "nenhuma"}, nome_arq, "sucesso")
    return Tarefa(
        nome=nome,
        perfil=perfil,
        modelo_documento=modelo,
        padrao_nome=gatilho.get("padrao_nome", "*.pdf"),
        status=status,
        passos=passos,
        sucesso=sucesso,
        campos_obrigatorios=tuple(dados.get("campos_obrigatorios") or ()),
        aprovado_em=dados.get("aprovado_em"),
        origem=caminho,
    )


def carregar_todos(pasta: Path) -> tuple[dict[str, Perfil], dict[str, Tarefa]]:
    perfis: dict[str, Perfil] = {}
    for caminho in sorted((pasta / "perfis").glob("*.yaml")):
        perfil = carregar_perfil(caminho)
        perfis[perfil.nome] = perfil
    tarefas: dict[str, Tarefa] = {}
    for caminho in sorted((pasta / "tarefas").glob("*.yaml")):
        if caminho.name.endswith(".rascunho.yaml"):
            continue
        tarefa = carregar_tarefa(caminho, perfis)
        if tarefa.nome in tarefas:
            raise ErroPlaybook(f"tarefa duplicada: {tarefa.nome}")
        tarefas[tarefa.nome] = tarefa
    return perfis, tarefas

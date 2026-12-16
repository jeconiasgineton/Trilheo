"""Converte a gravação em passos de playbook (rascunho, sempre com status a_confirmar)."""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from agente_trilheo.navegador.gravador import EventoGravado

PALAVRAS_ENVIO = re.compile(r"\b(salvar|enviar|confirmar|concluir|finalizar|submit)\b", re.I)


def _norm(texto: Any) -> str:
    s = unicodedata.normalize("NFKD", str(texto or ""))
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", s).strip().lower()


def _alvo_de(descritor: dict[str, Any] | None) -> dict[str, Any] | None:
    """Escolhe seletores em ordem de estabilidade: testid > papel+nome > rótulo > texto > placeholder > CSS."""
    if not descritor:
        return None
    candidatos: list[dict[str, Any]] = []
    if descritor.get("testid"):
        candidatos.append({"testid": descritor["testid"]})
    if descritor.get("papel") and descritor.get("nome"):
        candidatos.append({"papel": descritor["papel"], "nome": descritor["nome"]})
    if descritor.get("rotulo"):
        candidatos.append({"rotulo": descritor["rotulo"]})
    if descritor.get("texto") and descritor.get("tag") in ("button", "a", "label"):
        candidatos.append({"papel": descritor.get("papel") or "button", "nome": descritor["texto"]})
    if descritor.get("placeholder"):
        candidatos.append({"placeholder": descritor["placeholder"]})
    if descritor.get("css"):
        candidatos.append({"css": descritor["css"]})
    if not candidatos:
        return None
    return {"principal": candidatos[0], "alternativo": candidatos[1] if len(candidatos) > 1 else None}


def _rotulo_humano(descritor: dict[str, Any] | None) -> str:
    if not descritor:
        return "campo"
    return descritor.get("nome") or descritor.get("rotulo") or descritor.get("texto") or descritor.get("name") or "campo"


def _placeholder_pdf(valor: str, amostra: dict[str, Any] | None) -> str | None:
    """Se o valor digitado for igual a um dado do PDF de amostra, usa o placeholder em vez do texto fixo."""
    if not amostra or not valor:
        return None
    pdf = amostra.get("pdf", {})
    mapa = [
        ("placa", pdf.get("placa")),
        ("motorista", pdf.get("motorista")),
        ("data", pdf.get("data")),
        ("data_br", pdf.get("data_br")),
        ("situacao", pdf.get("situacao")),
    ]
    for chave, esperado in mapa:
        if esperado and _norm(valor) == _norm(esperado):
            return "{pdf." + chave + "}"
    return None


def _item_do_pdf(texto: str, amostra: dict[str, Any] | None) -> int | None:
    if not amostra:
        return None
    alvo = _norm(texto)
    if not alvo:
        return None
    for indice, item in enumerate(amostra.get("pdf", {}).get("itens", [])):
        item_txt = _norm(item.get("texto"))
        if item_txt and (item_txt in alvo or alvo in item_txt):
            return indice
    return None


def _url_para_placeholder(url: str, url_tela: str | None) -> str:
    """A URL da tela fica na configuração local: no playbook entra como {tarefa.url}."""
    if url_tela and url.split("?")[0].rstrip("/") == url_tela.split("?")[0].rstrip("/"):
        return "{tarefa.url}"
    return url


def converter(
    eventos: list[EventoGravado],
    amostra: dict[str, Any] | None = None,
    url_tela: str | None = None,
) -> list[dict[str, Any]]:
    passos: list[dict[str, Any]] = []
    contadores: dict[str, int] = {}
    item_ja_gerado = False

    def novo_id(base: str) -> str:
        base = re.sub(r"[^a-z0-9]+", "_", _norm(base)).strip("_")[:30] or "passo"
        contadores[base] = contadores.get(base, 0) + 1
        return base if contadores[base] == 1 else f"{base}_{contadores[base]}"

    def adicionar(passo: dict[str, Any]) -> None:
        ultimo = passos[-1] if passos else None
        if ultimo and ultimo["acao"] == passo["acao"] and ultimo.get("alvo") == passo.get("alvo"):
            if passo["acao"] in ("clicar", "navegar"):
                return  # clique/navegação repetidos no mesmo alvo: um só
            if passo["acao"] in ("preencher", "selecionar", "marcar"):
                passos[-1] = passo  # mesmo campo editado várias vezes: vale o último valor
                return
        passos.append(passo)

    if url_tela:
        adicionar({"id": "abrir_formulario", "acao": "navegar", "url": "{tarefa.url}", "status": "a_confirmar",
                   "descricao": "Abrir a tela alvo (URL configurada para a tarefa)",
                   "verificacao": {"tipo": "nenhuma"}})

    for ev in eventos:
        if ev.tipo == "navegacao":
            if ev.url:
                url_passo = _url_para_placeholder(ev.url, url_tela)
                if passos and passos[-1].get("url") == url_passo:
                    continue
                adicionar({"id": novo_id("navegar"), "acao": "navegar", "url": url_passo, "status": "a_confirmar",
                           "descricao": "Navegação gravada", "verificacao": {"tipo": "nenhuma"}})
            continue

        descritor = ev.alvo
        alvo = _alvo_de(descritor)
        nome_humano = _rotulo_humano(descritor)

        if ev.tipo == "clique":
            if descritor and (PALAVRAS_ENVIO.search(descritor.get("nome") or "") or PALAVRAS_ENVIO.search(descritor.get("texto") or "")):
                adicionar({"id": novo_id("enviar"), "acao": "clicar", "alvo": alvo, "status": "a_confirmar",
                           "envio": True, "descricao": f"Envio do formulário ('{nome_humano}') — revisar",
                           "verificacao": {"tipo": "nenhuma"}})
            else:
                adicionar({"id": novo_id("clicar_" + nome_humano), "acao": "clicar", "alvo": alvo,
                           "status": "a_confirmar", "descricao": f"Clique em '{nome_humano}'",
                           "verificacao": {"tipo": "nenhuma"}})

        elif ev.tipo == "preencher":
            if ev.sensivel:
                valor: Any = "{segredo.senha}"
                nota = "Senha: valor vindo do Credential Manager (nunca gravado)"
            else:
                valor = _placeholder_pdf(ev.valor or "", amostra) or (ev.valor or "")
                nota = f"Preenchimento de '{nome_humano}'"
            adicionar({"id": novo_id("preencher_" + nome_humano), "acao": "preencher", "alvo": alvo,
                       "valor": valor, "status": "a_confirmar", "descricao": nota,
                       "verificacao": {"tipo": "valor", "valor": valor, "alvo": alvo}})

        elif ev.tipo == "selecionar":
            valor = _placeholder_pdf(ev.valor or "", amostra) or (ev.valor or "")
            adicionar({"id": novo_id("selecionar_" + nome_humano), "acao": "selecionar", "alvo": alvo,
                       "valor": valor, "status": "a_confirmar", "descricao": f"Seleção em '{nome_humano}'",
                       "verificacao": {"tipo": "nenhuma"}})

        elif ev.tipo == "marcar":
            indice = _item_do_pdf(nome_humano, amostra)
            if indice is not None:
                if not item_ja_gerado:
                    item_ja_gerado = True
                    # Seletor do item precisa ser templado: não usar testid/CSS fixos (são de um item só).
                    alvo_item = _alvo_de({
                        "tag": descritor.get("tag"),
                        "papel": descritor.get("papel") or "checkbox",
                        "nome": "{item.texto}",
                        "rotulo": "{item.texto}" if descritor.get("rotulo") else None,
                    }) if descritor else None
                    adicionar({"id": "marcar_itens_checklist", "acao": "marcar", "para_cada": "pdf.itens",
                               "alvo": alvo_item, "valor": "{item.marcado}", "status": "a_confirmar",
                               "descricao": "Um passo para todos os itens do PDF. Revisar: o seletor foi gerado a partir do item "
                                            f"gravado ('{nome_humano}') e pode precisar de ajuste.",
                               "verificacao": {"tipo": "nenhuma"}})
            else:
                marcado = bool(ev.marcado)
                adicionar({"id": novo_id("marcar_" + nome_humano), "acao": "marcar", "alvo": alvo,
                           "valor": marcado, "status": "a_confirmar", "descricao": f"Marcação de '{nome_humano}'",
                           "verificacao": {"tipo": "marcado", "valor": str(marcado).lower(), "alvo": alvo}})

        elif ev.tipo == "arquivo":
            adicionar({"id": "anexar_pdf", "acao": "anexar_arquivo", "alvo": alvo, "valor": "{pdf.caminho}",
                       "status": "a_confirmar", "descricao": "Anexa o PDF original (caminho vem do arquivo monitorado)",
                       "verificacao": {"tipo": "nenhuma"}})

    return passos

"""Modelo: checklist de carga e descarga (PDF de teste).

Formato esperado no texto do PDF (a confirmar com os PDFs reais):
    Motorista: <nome>
    Placa: <ABC1D23 ou ABC-1234>
    Data: dd/mm/aaaa
    <texto do item> [X] Sim        (uma opção: a opção é a resposta; [X] = marcado)
    <texto do item> [ ] Sim  [X] Não   (duas opções: a marcada é a resposta)
    Situação: APROVADO | REPROVADO
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

import pdfplumber

from agente_trilheo.documentos.base import ErroExtracao, ErroValidacao

# Rótulos aceitos: "Motorista:", "Nome do motorista:", "Motorista(a):" / "Placa:", "Placa do veículo:" /
# "Data:", "Data da inspeção:". Datas: dd/mm/aaaa ou aaaa-mm-dd.
RE_MOTORISTA = re.compile(r"^\s*(?:Nome\s+do\s+)?Motorista(?:\(a\))?\s*[:\-]\s*(?P<v>.+?)\s*$", re.I | re.M)
RE_PLACA = re.compile(r"Placa(?:\s+do\s+ve[ií]culo)?\s*[:\-]\s*(?P<v>[A-Z]{3}[-\s]?\d[A-Z0-9]\d{2})\b", re.I)
RE_DATA = re.compile(r"Data(?:\s+da\s+inspe[çc][ãa]o)?\s*[:\-]\s*(?P<v>\d{2}/\d{2}/\d{4}|\d{4}-\d{2}-\d{2})", re.I)
RE_SITUACAO = re.compile(r"Situa[çc][ãa]o\s*[:\-]\s*(?P<v>APROVAD[OA]|REPROVAD[OA])\b", re.I)
RE_OPCAO = re.compile(r"\[(?P<marca>[Xx ])\]\s*(?P<resp>Sim|N[ãa]o)\b", re.I)
SEPARADORES = " .:-–—_…"
RE_NUMERACAO = re.compile(r"^\s*\d{1,3}\s*[.)\-]\s+")


@dataclass
class Item:
    texto: str
    marcado: bool
    resposta: str | None  # "Sim" | "Não" | None (sem marcação)


@dataclass
class DadosChecklist:
    motorista: str | None
    placa: str | None
    data: str | None  # ISO yyyy-mm-dd
    situacao: str | None  # APROVADO | REPROVADO
    itens: list[Item] = field(default_factory=list)
    nome_arquivo: str = ""
    caminho: str = ""
    avisos: list[str] = field(default_factory=list)


def _normalizar_texto(texto: str) -> str:
    return unicodedata.normalize("NFC", texto).replace(" ", " ")


def _normalizar_placa(valor: str) -> str:
    return re.sub(r"[-\s]", "", valor).upper()


def _normalizar_resposta(valor: str) -> str:
    return "Sim" if valor.lower() == "sim" else "Não"


def _interpretar_item(linha: str) -> Item | None:
    """Regra:
    - linha com UMA opção ('[X] Sim' ou '[ ] Não'): a opção é a resposta; [X] = caixa marcada.
    - linha com DUAS opções ('[ ] Sim  [X] Não'): resposta é a opção marcada; se nenhuma, sem resposta.
    """
    opcoes = list(RE_OPCAO.finditer(linha))
    if not opcoes:
        return None
    texto = RE_OPCAO.sub(" ", linha)
    texto = RE_NUMERACAO.sub("", texto)  # "3. Extintor..." -> "Extintor..."
    texto = re.sub(r"\s+", " ", texto).strip(SEPARADORES)
    if not texto:
        return None
    if len(opcoes) == 1:
        unica = opcoes[0]
        return Item(
            texto=texto,
            marcado=unica.group("marca").strip().lower() == "x",
            resposta=_normalizar_resposta(unica.group("resp")),
        )
    marcada = next((m for m in opcoes if m.group("marca").strip().lower() == "x"), None)
    return Item(
        texto=texto,
        marcado=marcada is not None,
        resposta=_normalizar_resposta(marcada.group("resp")) if marcada else None,
    )


def interpretar_texto(texto: str, nome_arquivo: str = "", caminho: str = "") -> DadosChecklist:
    """Parte pura (sem I/O): transforma o texto do PDF em dados do checklist."""
    texto = _normalizar_texto(texto)

    def primeiro(regex: re.Pattern[str]) -> str | None:
        achado = regex.search(texto)
        return achado.group("v").strip() if achado else None

    motorista = primeiro(RE_MOTORISTA)
    placa_bruta = primeiro(RE_PLACA)
    data_bruta = primeiro(RE_DATA)
    situacao_bruta = primeiro(RE_SITUACAO)

    data_iso = None
    if data_bruta:
        for formato in ("%d/%m/%Y", "%Y-%m-%d"):
            try:
                data_iso = datetime.strptime(data_bruta, formato).date().isoformat()
                break
            except ValueError:
                data_iso = None

    itens: list[Item] = []
    avisos: list[str] = []
    for linha in texto.splitlines():
        item = _interpretar_item(linha)
        if item is not None:
            itens.append(item)
            if item.resposta is None:
                avisos.append(f"item sem marcação: {item.texto[:60]}")

    return DadosChecklist(
        motorista=motorista,
        placa=_normalizar_placa(placa_bruta) if placa_bruta else None,
        data=data_iso,
        situacao=situacao_bruta.upper().replace("APROVADA", "APROVADO").replace("REPROVADA", "REPROVADO") if situacao_bruta else None,
        itens=itens,
        nome_arquivo=nome_arquivo,
        caminho=caminho,
        avisos=avisos,
    )


class ModeloChecklistCargaDescarga:
    nome = "checklist_carga_descarga"
    campos_obrigatorios = ("motorista", "placa", "data", "situacao", "itens")

    def extrair(self, caminho: Path) -> DadosChecklist:
        try:
            with pdfplumber.open(caminho) as pdf:
                paginas = [p.extract_text() or "" for p in pdf.pages]
        except Exception as erro:  # pdfplumber lança várias exceções para arquivos corrompidos
            raise ErroExtracao(f"não foi possível ler o PDF: {type(erro).__name__}") from erro
        texto = "\n".join(paginas).strip()
        if not texto:
            raise ErroExtracao("PDF sem texto extraível (provavelmente digitalizado; OCR não está ativo)")
        return interpretar_texto(texto, nome_arquivo=caminho.name, caminho=str(caminho))

    def validar(self, dados: DadosChecklist) -> list[str]:
        faltando = []
        if not dados.motorista:
            faltando.append("motorista")
        if not dados.placa:
            faltando.append("placa")
        if not dados.data:
            faltando.append("data")
        if not dados.situacao:
            faltando.append("situacao")
        if not dados.itens:
            faltando.append("itens")
        return faltando

    def validar_ou_falhar(self, dados: DadosChecklist) -> None:
        faltando = self.validar(dados)
        if faltando:
            raise ErroValidacao(faltando)

    def contexto(self, dados: DadosChecklist) -> dict[str, Any]:
        """Valores disponíveis para os placeholders dos playbooks, ex.: {pdf.placa}."""
        data_br = datetime.strptime(dados.data, "%Y-%m-%d").strftime("%d/%m/%Y") if dados.data else None
        return {
            "pdf": {
                "motorista": dados.motorista,
                "placa": dados.placa,
                "data": dados.data,
                "data_br": data_br,
                "situacao": dados.situacao,
                "nome_arquivo": dados.nome_arquivo,
                "caminho": dados.caminho,
                "itens": [asdict(i) for i in dados.itens],
            }
        }

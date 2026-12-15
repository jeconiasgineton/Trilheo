"""Extratores de PDF por modelo de documento. Cada modelo tem sua própria camada de extração."""

from agente_trilheo.documentos.base import ErroExtracao, ErroValidacao, ModeloDocumento
from agente_trilheo.documentos.checklist_carga_descarga import ModeloChecklistCargaDescarga

MODELOS: dict[str, ModeloDocumento] = {
    ModeloChecklistCargaDescarga.nome: ModeloChecklistCargaDescarga(),
}

__all__ = ["MODELOS", "ErroExtracao", "ErroValidacao", "ModeloDocumento"]

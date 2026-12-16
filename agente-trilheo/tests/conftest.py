from __future__ import annotations

import functools
import http.server
import os
import threading
from pathlib import Path

import pytest

from agente_trilheo.configuracao import Configuracao, SistemaConfig, TarefaConfig

RAIZ = Path(__file__).resolve().parent.parent
PASTA_PDFS = RAIZ / "tests" / "fixtures" / "checklists"
PASTA_PAGINAS = RAIZ / "tests" / "fixtures" / "paginas"
PASTA_PLAYBOOKS = RAIZ / "playbooks"


def chromium_disponivel() -> bool:
    return bool(os.environ.get("AGENTE_CHROMIUM_PATH")) or os.environ.get("AGENTE_TESTES_NAVEGADOR") == "1"


requer_navegador = pytest.mark.skipif(
    not chromium_disponivel(),
    reason="defina AGENTE_CHROMIUM_PATH (ou AGENTE_TESTES_NAVEGADOR=1) para testes com Chromium",
)


@pytest.fixture
def cfg_tmp(tmp_path: Path) -> Configuracao:
    monitorada = tmp_path / "Modelos de formularios testes"
    monitorada.mkdir()
    return Configuracao(
        pasta_monitorada=monitorada,
        pasta_erro=tmp_path / "_erro",
        pasta_processados=tmp_path / "_processados",
        pasta_playbooks=PASTA_PLAYBOOKS,
        estabilidade_s=0.0,
        tentativas=2,
        navegador_visivel=False,
        sistemas={"teste-local": SistemaConfig(nome="teste-local", perfil="trilheo",
                                               url="http://127.0.0.1:9/", usuario="operador@teste.local")},
        tarefas={"checklist_carga_descarga": TarefaConfig(nome="checklist_carga_descarga",
                                                          sistema="teste-local",
                                                          url="http://127.0.0.1:9/forms/checklist")},
    )


@pytest.fixture
def servidor_local():
    """Serve tests/fixtures/paginas em 127.0.0.1 numa porta livre (só para testes de navegador)."""
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(PASTA_PAGINAS))
    handler.log_message = lambda *a, **k: None  # type: ignore[method-assign]
    servidor = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=servidor.serve_forever, daemon=True)
    thread.start()
    porta = servidor.server_address[1]
    yield f"http://127.0.0.1:{porta}"
    servidor.shutdown()
    servidor.server_close()

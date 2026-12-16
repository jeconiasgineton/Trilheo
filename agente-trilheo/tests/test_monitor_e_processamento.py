"""Detecção de arquivo: um PDF salvo na pasta é processado uma única vez."""

from __future__ import annotations

import asyncio
import shutil

from agente_trilheo.monitor import MonitorPasta, eh_temporario
from agente_trilheo.navegador.executor import ResultadoExecucao
from agente_trilheo.playbook import carregar_todos
from agente_trilheo.politica import Politica
from agente_trilheo.registro import RegistroProcessados
from agente_trilheo.servico.processador import Processador
from agente_trilheo.monitor import calcular_sha256
from tests.conftest import PASTA_PDFS, PASTA_PLAYBOOKS


class Relogio:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


def test_ignora_temporarios_e_nao_pdf():
    assert eh_temporario("checklist.pdf.tmp")
    assert eh_temporario("arquivo.crdownload")
    assert eh_temporario("~$checklist.pdf")
    assert not eh_temporario("checklist.pdf")


def test_entrega_arquivo_so_depois_de_estabilizar(cfg_tmp):
    politica = Politica(cfg_tmp)
    relogio = Relogio()
    monitor = MonitorPasta(cfg_tmp.pasta_monitorada, politica, estabilidade_s=2.0, relogio=relogio)
    destino = cfg_tmp.pasta_monitorada / "novo.pdf"
    destino.write_bytes(b"parte 1")
    (cfg_tmp.pasta_monitorada / "copia.pdf.tmp").write_bytes(b"x")

    assert monitor.varrer() == []  # acabou de aparecer
    relogio.t = 1.0
    destino.write_bytes(b"parte 1 e parte 2")  # ainda sendo escrito
    assert monitor.varrer() == []
    relogio.t = 2.5
    assert monitor.varrer() == []  # estabilidade reiniciou no momento da escrita (t=1.0)
    relogio.t = 3.1
    prontos = monitor.varrer()
    assert [p.caminho.name for p in prontos] == ["novo.pdf"]
    assert prontos[0].sha256 == calcular_sha256(destino)


def test_arquivo_entregue_nao_volta_sem_alteracao(cfg_tmp):
    politica = Politica(cfg_tmp)
    relogio = Relogio()
    monitor = MonitorPasta(cfg_tmp.pasta_monitorada, politica, estabilidade_s=0.0, relogio=relogio)
    shutil.copy(PASTA_PDFS / "checklist_aprovado_01.pdf", cfg_tmp.pasta_monitorada / "a.pdf")
    assert len(monitor.varrer()) == 1
    assert monitor.varrer() == []
    assert monitor.varrer() == []


def _processador(cfg, registro, executor, confirmar=True):
    """Usa o playbook de exemplo. Para testar o fluxo de execução, confirma os passos EM MEMÓRIA
    (o arquivo do playbook continua como rascunho)."""
    import dataclasses

    perfis, tarefas = carregar_todos(PASTA_PLAYBOOKS)
    if confirmar:
        tarefas = {
            nome: dataclasses.replace(
                t,
                status="confirmado",
                passos=tuple(dataclasses.replace(p, status="confirmado") for p in t.passos),
            )
            for nome, t in tarefas.items()
        }
    return Processador(cfg, Politica(cfg), registro, perfis, tarefas, executor)


def test_pdf_salvo_na_pasta_e_processado_uma_unica_vez(cfg_tmp, tmp_path):
    chamadas = []

    async def executor_falso(tarefa, perfil, sistema, url, contexto, cfg, politica, *, enviar):
        chamadas.append(contexto["pdf"]["placa"])
        return ResultadoExecucao(sucesso=True, enviado=enviar)

    politica = Politica(cfg_tmp)
    relogio = Relogio()
    monitor = MonitorPasta(cfg_tmp.pasta_monitorada, politica, estabilidade_s=0.0, relogio=relogio)
    with RegistroProcessados(tmp_path / "registro.db") as registro:
        processador = _processador(cfg_tmp, registro, executor_falso)

        async def rodar_varreduras(n):
            for _ in range(n):
                for arq in monitor.varrer():
                    await processador.processar(arq)

        shutil.copy(PASTA_PDFS / "checklist_aprovado_01.pdf", cfg_tmp.pasta_monitorada / "checklist.pdf")
        asyncio.run(rodar_varreduras(5))
        assert chamadas == ["ABC1D23"]
        assert (cfg_tmp.pasta_processados / "checklist.pdf").exists()
        assert not (cfg_tmp.pasta_monitorada / "checklist.pdf").exists()  # movido, nunca apagado

        # Mesmo conteúdo salvo de novo (outro nome): o registro impede novo envio.
        shutil.copy(PASTA_PDFS / "checklist_aprovado_01.pdf", cfg_tmp.pasta_monitorada / "de_novo.pdf")
        asyncio.run(rodar_varreduras(3))
        assert chamadas == ["ABC1D23"]


def test_pdf_alterado_conta_como_novo_arquivo(cfg_tmp, tmp_path):
    chamadas = []

    async def executor_falso(tarefa, perfil, sistema, url, contexto, cfg, politica, *, enviar):
        chamadas.append(contexto["pdf"]["placa"])
        return ResultadoExecucao(sucesso=True, enviado=enviar)

    politica = Politica(cfg_tmp)
    monitor = MonitorPasta(cfg_tmp.pasta_monitorada, politica, estabilidade_s=0.0, relogio=Relogio())
    with RegistroProcessados(tmp_path / "registro.db") as registro:
        processador = _processador(cfg_tmp, registro, executor_falso)
        alvo = cfg_tmp.pasta_monitorada / "checklist.pdf"
        shutil.copy(PASTA_PDFS / "checklist_aprovado_01.pdf", alvo)

        async def varrer():
            for arq in monitor.varrer():
                await processador.processar(arq)

        asyncio.run(varrer())
        shutil.copy(PASTA_PDFS / "checklist_aprovado_02.pdf", alvo)  # mesmo nome, conteúdo novo
        asyncio.run(varrer())
        assert chamadas == ["ABC1D23", "BRA2E19"]


def test_falha_de_validacao_vai_para_erro_sem_enviar(cfg_tmp, tmp_path):
    chamadas = []

    async def executor_falso(*a, **k):
        chamadas.append(1)
        return ResultadoExecucao(sucesso=True)

    ruim = cfg_tmp.pasta_monitorada / "sem_placa.pdf"
    from reportlab.pdfgen import canvas
    pdf = canvas.Canvas(str(ruim))
    pdf.drawString(50, 800, "Motorista: Teste Silva")
    pdf.drawString(50, 780, "Situação: APROVADO")
    pdf.save()

    politica = Politica(cfg_tmp)
    monitor = MonitorPasta(cfg_tmp.pasta_monitorada, politica, estabilidade_s=0.0, relogio=Relogio())
    with RegistroProcessados(tmp_path / "registro.db") as registro:
        processador = _processador(cfg_tmp, registro, executor_falso)
        resultados = [asyncio.run(processador.processar(a)) for a in monitor.varrer()]
    assert chamadas == []
    assert resultados[0].status == "erro"
    assert "placa" in resultados[0].motivo
    assert (cfg_tmp.pasta_erro / "sem_placa.pdf").exists()


def test_falha_de_execucao_tenta_uma_vez_e_depois_vai_para_erro(cfg_tmp, tmp_path):
    chamadas = []

    async def executor_falso(*a, **k):
        chamadas.append(1)
        return ResultadoExecucao(sucesso=False, erro="seletor não encontrou elemento")

    shutil.copy(PASTA_PDFS / "checklist_reprovado_06.pdf", cfg_tmp.pasta_monitorada / "r.pdf")
    politica = Politica(cfg_tmp)
    monitor = MonitorPasta(cfg_tmp.pasta_monitorada, politica, estabilidade_s=0.0, relogio=Relogio())
    with RegistroProcessados(tmp_path / "registro.db") as registro:
        processador = _processador(cfg_tmp, registro, executor_falso)
        resultados = [asyncio.run(processador.processar(a)) for a in monitor.varrer()]
    assert len(chamadas) == 2  # 1 tentativa + 1 nova tentativa
    assert resultados[0].status == "erro"
    assert (cfg_tmp.pasta_erro / "r.pdf").exists()


def test_nao_repete_envio_quando_ele_ja_ocorreu(cfg_tmp, tmp_path):
    chamadas = []

    async def executor_falso(*a, **k):
        chamadas.append(1)
        return ResultadoExecucao(sucesso=False, enviado=True, erro="confirmação não apareceu")

    shutil.copy(PASTA_PDFS / "checklist_aprovado_03.pdf", cfg_tmp.pasta_monitorada / "e.pdf")
    politica = Politica(cfg_tmp)
    monitor = MonitorPasta(cfg_tmp.pasta_monitorada, politica, estabilidade_s=0.0, relogio=Relogio())
    with RegistroProcessados(tmp_path / "registro.db") as registro:
        processador = _processador(cfg_tmp, registro, executor_falso)
        resultados = [asyncio.run(processador.processar(a)) for a in monitor.varrer()]
    assert len(chamadas) == 1
    assert "conferir no Trilheo" in resultados[0].motivo


def test_pdf_sem_tarefa_correspondente_fica_no_lugar(cfg_tmp, tmp_path):
    shutil.copy(PASTA_PDFS / "checklist_aprovado_04.pdf", cfg_tmp.pasta_monitorada / "outro_formulario.txt.pdf")
    # Só há tarefa para *.pdf, então renomeamos a tarefa para um padrão que não casa.
    perfis, tarefas = carregar_todos(PASTA_PLAYBOOKS)
    tarefa = tarefas["checklist_carga_descarga"]
    import dataclasses
    tarefas = {tarefa.nome: dataclasses.replace(tarefa, padrao_nome="*carga*.pdf")}
    politica = Politica(cfg_tmp)
    monitor = MonitorPasta(cfg_tmp.pasta_monitorada, politica, estabilidade_s=0.0, relogio=Relogio())
    with RegistroProcessados(tmp_path / "registro.db") as registro:
        processador = Processador(cfg_tmp, politica, registro, perfis, tarefas, None)
        resultados = [asyncio.run(processador.processar(a)) for a in monitor.varrer()]
    assert resultados[0].status == "ignorado"
    assert (cfg_tmp.pasta_monitorada / "outro_formulario.txt.pdf").exists()


def test_tarefa_nao_confirmada_nao_move_nem_registra(cfg_tmp, tmp_path):
    chamadas = []

    async def executor_falso(*a, **k):
        chamadas.append(1)
        return ResultadoExecucao(sucesso=True)

    shutil.copy(PASTA_PDFS / "checklist_aprovado_05.pdf", cfg_tmp.pasta_monitorada / "p.pdf")
    politica = Politica(cfg_tmp)
    monitor = MonitorPasta(cfg_tmp.pasta_monitorada, politica, estabilidade_s=0.0, relogio=Relogio())
    with RegistroProcessados(tmp_path / "registro.db") as registro:
        processador = _processador(cfg_tmp, registro, executor_falso, confirmar=False)
        resultados = [asyncio.run(processador.processar(a)) for a in monitor.varrer()]
        assert registro.listar() == []  # não registrado: vai ser processado depois da confirmação
    assert chamadas == []
    assert resultados[0].status == "pendente"
    assert (cfg_tmp.pasta_monitorada / "p.pdf").exists()  # não foi para _erro

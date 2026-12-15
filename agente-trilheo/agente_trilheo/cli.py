"""Interface de linha de comando.

  agente configurar                       grava credenciais do Trilheo e chave da Anthropic
  agente validar-playbooks                valida sistemas/ e tarefas/ sem executar nada
  agente extrair --arquivo X.pdf          mostra os dados extraídos do PDF (sem navegador)
  agente treinar --sistema S --tarefa T   gravação + rascunho de tarefa (--descricao para linguagem natural)
  agente treinar --tarefa T --confirmar   promove o rascunho revisado para tarefa executável
  agente testar --tarefa T --arquivo X    dry run: preenche tudo, NÃO envia (use --enviar para enviar)
  agente executar                         monitora a pasta e processa os PDFs (modo serviço)
  agente executar --tarefa T --arquivo X  processa um PDF uma vez
  agente registro --listar | --liberar H  consulta/libera registros de arquivos processados
  agente tarefa-agendada                  registra o início automático no logon (Windows)
"""

from __future__ import annotations

import argparse
import asyncio
import getpass
import json
import logging
import os
import sys
from pathlib import Path

from agente_trilheo import caminhos, segredos
from agente_trilheo.configuracao import Configuracao, ErroConfiguracao
from agente_trilheo.documentos import MODELOS
from agente_trilheo.logs import configurar_logs
from agente_trilheo.mascaramento import mascarar_nome
from agente_trilheo.monitor import ArquivoPronto, calcular_sha256
from agente_trilheo.playbook import ErroPlaybook, carregar_todos
from agente_trilheo.politica import Politica, ViolacaoPolitica
from agente_trilheo.registro import RegistroProcessados

log = logging.getLogger("agente_trilheo.cli")


def _ajustar_navegador() -> None:
    """Usa o Chromium empacotado no instalador, se estiver presente."""
    if "PLAYWRIGHT_BROWSERS_PATH" not in os.environ:
        empacotado = caminhos.pasta_navegadores_empacotados()
        if empacotado:
            os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(empacotado)


def _carregar_playbooks(cfg: Configuracao):
    return carregar_todos(cfg.pasta_playbooks)


def _abrir_pdf_monitorado(politica: Politica, arquivo: str) -> Path:
    caminho = Path(arquivo).resolve()
    politica.exigir_leitura(caminho)  # o agente só lê a pasta monitorada
    if not caminho.is_file():
        raise FileNotFoundError(f"arquivo não encontrado: {caminho.name}")
    return caminho


# ----------------------------------------------------------------- comandos
def cmd_configurar(args: argparse.Namespace, cfg: Configuracao) -> int:
    if not args.somente_chave_api:
        usuario = input("Usuário (e-mail) do Trilheo: ").strip()
        senha = getpass.getpass("Senha do Trilheo (não aparece na tela): ")
        if not usuario or not senha:
            print("Usuário e senha são obrigatórios.", file=sys.stderr)
            return 2
        segredos.gravar(segredos.CHAVE_TRILHEO_USUARIO, usuario)
        segredos.gravar(segredos.CHAVE_TRILHEO_SENHA, senha)
        print("Credenciais do Trilheo gravadas no Windows Credential Manager.")
    chave = getpass.getpass("Chave da API Anthropic (Enter para pular): ").strip()
    if chave:
        segredos.gravar(segredos.CHAVE_ANTHROPIC, chave)
        print("Chave da Anthropic gravada no Windows Credential Manager.")
    return 0


def cmd_validar(args: argparse.Namespace, cfg: Configuracao) -> int:
    sistemas, tarefas = _carregar_playbooks(cfg)
    print(f"Sistemas: {', '.join(sistemas) or '(nenhum)'}")
    for t in tarefas.values():
        pend = t.passos_pendentes()
        estado = "CONFIRMADA" if t.confirmada else f"pendente ({len(pend)} passo(s) a confirmar)"
        print(f"Tarefa {t.nome}: {len(t.passos)} passo(s), ambiente={t.ambiente}, {estado}")
    return 0


def cmd_extrair(args: argparse.Namespace, cfg: Configuracao) -> int:
    politica = Politica(cfg)
    caminho = _abrir_pdf_monitorado(politica, args.arquivo)
    modelo = MODELOS[args.modelo]
    dados = modelo.extrair(caminho)
    faltando = modelo.validar(dados)
    saida = {"valido": not faltando, "faltando": faltando, "avisos": dados.avisos, **modelo.contexto(dados)}
    print(json.dumps(saida, ensure_ascii=False, indent=2))
    return 0 if not faltando else 1


def cmd_treinar(args: argparse.Namespace, cfg: Configuracao) -> int:
    from agente_trilheo.treinamento import conversor, linguagem, rascunho
    from agente_trilheo.treinamento.sessao_treino import gravar_sessao

    sistemas, _ = _carregar_playbooks(cfg)
    pasta_tarefas = cfg.pasta_playbooks / "tarefas"
    politica = Politica(cfg)

    if args.confirmar:
        origem = rascunho.caminho_rascunho(pasta_tarefas, args.tarefa)
        if not origem.exists():
            print(f"Rascunho não encontrado: {origem}. Rode `agente treinar --tarefa {args.tarefa} ...` antes.", file=sys.stderr)
            return 2
        final = rascunho.promover(origem, sistemas)
        print(f"Tarefa confirmada: {final}")
        return 0

    if not args.sistema or args.sistema not in sistemas:
        print(f"Sistema '{args.sistema}' não encontrado em {cfg.pasta_playbooks / 'sistemas'}", file=sys.stderr)
        return 2

    sistema = sistemas[args.sistema]
    url = args.url or sistema.url_base
    amostra = None
    if args.arquivo:
        caminho = _abrir_pdf_monitorado(politica, args.arquivo)
        modelo = MODELOS[args.modelo]
        dados = modelo.extrair(caminho)
        amostra = modelo.contexto(dados)
        print(f"PDF de amostra lido: {caminho.name} (campos iguais a este PDF viram placeholders)")

    eventos = []
    if not args.sem_gravacao:
        eventos = asyncio.run(gravar_sessao(politica, url, visivel=cfg.navegador_visivel))
        print(f"{len(eventos)} evento(s) gravado(s).")

    if not eventos and not args.descricao:
        print("Nada a treinar: grave ações (sem --sem-gravacao) ou informe --descricao.", file=sys.stderr)
        return 2

    passos = conversor.converter(eventos, amostra=amostra, url_inicial=url)
    if args.descricao:
        try:
            passos = asyncio.run(linguagem.planejar(args.descricao, passos, cfg.modelo_claude))
            print("Descrição em linguagem natural aplicada: revise a ordem no rascunho.")
        except Exception as erro:  # noqa: BLE001 - a gravação continua válida sem o complemento
            print(f"Não foi possível interpretar a descrição ({type(erro).__name__}); rascunho mantido só com a gravação.", file=sys.stderr)
            log.warning("linguagem natural falhou: %s", type(erro).__name__)

    if not any(p["acao"] != "navegar" for p in passos):
        print("Nenhum passo de preenchimento/clique gerado. Grave ações ou use --descricao.", file=sys.stderr)
        return 2

    dados = rascunho.montar_tarefa(
        args.tarefa,
        sistema.nome,
        passos,
        modelo_documento=args.modelo,
        destino_url=url,
        ambiente="teste",
        descricao=args.descricao,
    )
    caminho = rascunho.escrever_rascunho(rascunho.caminho_rascunho(pasta_tarefas, args.tarefa), dados)
    try:
        tarefa = rascunho.validar_rascunho(caminho, sistemas)
        print(f"Rascunho válido com {len(tarefa.passos)} passo(s): {caminho}")
    except ErroPlaybook as erro:
        print(f"Rascunho salvo, mas com erro de validação: {erro}", file=sys.stderr)
    print("\nPróximos passos:\n"
          f"  1. Revise {caminho.name}: ajuste seletores, valores e verificações.\n"
          "  2. Troque o status de cada passo de a_confirmar para confirmado.\n"
          f"  3. Rode: agente treinar --tarefa {args.tarefa} --confirmar")
    return 0


def cmd_testar(args: argparse.Namespace, cfg: Configuracao) -> int:
    return _rodar_tarefa(args, cfg, enviar=args.enviar)


def _rodar_tarefa(args: argparse.Namespace, cfg: Configuracao, enviar: bool) -> int:
    from agente_trilheo.servico.execucao import executar_com_navegador

    sistemas, tarefas = _carregar_playbooks(cfg)
    if args.tarefa not in tarefas:
        print(f"Tarefa '{args.tarefa}' não encontrada.", file=sys.stderr)
        return 2
    tarefa = tarefas[args.tarefa]
    politica = Politica(cfg)

    if enviar:
        print(f"ATENÇÃO: o envio será feito no ambiente '{tarefa.ambiente}' ({tarefa.destino_url}).")
        if input("Digite ENVIAR para confirmar: ").strip() != "ENVIAR":
            print("Envio cancelado.")
            return 1

    pdf = _abrir_pdf_monitorado(politica, args.arquivo)
    modelo = MODELOS[tarefa.modelo_documento]
    dados = modelo.extrair(pdf)
    faltando = modelo.validar(dados)
    if faltando:
        print("Campos obrigatórios ausentes; nada foi enviado: " + ", ".join(faltando), file=sys.stderr)
        return 1
    contexto = modelo.contexto(dados)
    print(f"Dados: motorista={mascarar_nome(dados.motorista or '')} placa={dados.placa} "
          f"data={dados.data} situacao={dados.situacao} itens={len(dados.itens)}")

    resultado = asyncio.run(
        executar_com_navegador(tarefa, sistemas[tarefa.sistema], contexto, cfg, politica, enviar=enviar)
    )
    for p in resultado.passos:
        print(f"  [{p.status:9}] {p.id} ({p.acao}) {p.detalhe}")
    if resultado.sucesso:
        print("RESULTADO: OK" + (" (envio realizado)" if resultado.enviado else " (dry run, nada enviado)"))
        return 0
    print(f"RESULTADO: FALHOU - {resultado.erro}")
    return 1


def cmd_executar(args: argparse.Namespace, cfg: Configuracao) -> int:
    if args.arquivo:
        return _executar_um_arquivo(args, cfg)
    return _executar_monitor(args, cfg)


def _montar_processador(cfg: Configuracao, registro: RegistroProcessados, tarefa_unica: str | None):
    from agente_trilheo.servico.execucao import executar_com_navegador
    from agente_trilheo.servico.processador import Processador

    sistemas, tarefas = _carregar_playbooks(cfg)
    if tarefa_unica:
        if tarefa_unica not in tarefas:
            raise ErroPlaybook(f"tarefa '{tarefa_unica}' não encontrada")
        tarefas = {tarefa_unica: tarefas[tarefa_unica]}
    politica = Politica(cfg)
    return Processador(cfg, politica, registro, sistemas, tarefas, executar_com_navegador), politica


def _executar_um_arquivo(args: argparse.Namespace, cfg: Configuracao) -> int:
    politica = Politica(cfg)
    pdf = _abrir_pdf_monitorado(politica, args.arquivo)
    with RegistroProcessados() as registro:
        processador, _ = _montar_processador(cfg, registro, args.tarefa)
        arq = ArquivoPronto(caminho=pdf, sha256=calcular_sha256(pdf), tamanho=pdf.stat().st_size)
        resultado = asyncio.run(processador.processar(arq))
    print(f"{resultado.arquivo}: {resultado.status} {resultado.motivo}".strip())
    return 0 if resultado.status in ("concluido", "duplicado", "ignorado") else 1


def _executar_monitor(args: argparse.Namespace, cfg: Configuracao) -> int:
    from agente_trilheo.servico.loop import rodar_monitor

    async def principal() -> None:
        parar = asyncio.Event()
        with RegistroProcessados() as registro:
            processador, politica = _montar_processador(cfg, registro, args.tarefa)
            await rodar_monitor(cfg, politica, registro, processador, parar)

    try:
        asyncio.run(principal())
    except KeyboardInterrupt:
        print("Encerrado pelo usuário.")
    return 0


NOME_TAREFA = "AgenteTrilheo"


def cmd_tarefa_agendada(args: argparse.Namespace, cfg: Configuracao) -> int:
    """Registra/remove a tarefa do Windows que inicia o monitor no logon do usuário.
    Usa lista de argumentos (sem escape manual de aspas no instalador)."""
    if sys.platform != "win32":
        print("tarefa-agendada só funciona no Windows.", file=sys.stderr)
        return 2
    import subprocess

    if args.remover:
        resultado = subprocess.run(["schtasks", "/Delete", "/F", "/TN", NOME_TAREFA], check=False)
        return resultado.returncode

    config = Path(args.config).resolve() if args.config else caminhos.caminho_config_padrao()
    if getattr(sys, "frozen", False):
        comando = [sys.executable, "--config", str(config), "executar"]
    else:
        comando = [sys.executable, "-m", "agente_trilheo", "--config", str(config), "executar"]
    tr = subprocess.list2cmdline(comando)
    resultado = subprocess.run(
        ["schtasks", "/Create", "/F", "/SC", "ONLOGON", "/TN", NOME_TAREFA, "/TR", tr, "/RL", "LIMITED"],
        check=False,
    )
    if resultado.returncode == 0:
        print(f"Tarefa '{NOME_TAREFA}' registrada: o monitor inicia no logon.")
    return resultado.returncode


def cmd_registro(args: argparse.Namespace, cfg: Configuracao) -> int:
    with RegistroProcessados() as registro:
        if args.liberar:
            n = registro.liberar(args.liberar)
            print(f"{n} registro(s) liberado(s). Confira no Trilheo antes de reprocessar.")
            return 0
        for r in registro.listar():
            print(f"{r.atualizado_em}  {r.status:12} {r.nome}  {r.sha256[:12]}  {r.motivo or ''}")
    return 0


# ---------------------------------------------------------------- parser
def construir_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="agente", description="Agente Trilheo")
    p.add_argument("--config", help="caminho do agente.yaml (padrão: %%APPDATA%%\\AgenteTrilheo\\agente.yaml)")
    sub = p.add_subparsers(dest="comando", required=True)

    c = sub.add_parser("configurar", help="grava credenciais no Credential Manager")
    c.add_argument("--somente-chave-api", action="store_true")
    c.set_defaults(func=cmd_configurar)

    v = sub.add_parser("validar-playbooks", help="valida sistemas e tarefas")
    v.set_defaults(func=cmd_validar)

    e = sub.add_parser("extrair", help="mostra dados extraídos de um PDF")
    e.add_argument("--arquivo", required=True)
    e.add_argument("--modelo", default="checklist_carga_descarga", choices=sorted(MODELOS))
    e.set_defaults(func=cmd_extrair)

    t = sub.add_parser("treinar", help="grava a tela e gera rascunho de tarefa")
    t.add_argument("--sistema")
    t.add_argument("--tarefa", required=True)
    t.add_argument("--url", help="tela de destino (padrão: url_base do sistema)")
    t.add_argument("--arquivo", help="PDF de amostra: valores iguais viram placeholders")
    t.add_argument("--modelo", default="checklist_carga_descarga", choices=sorted(MODELOS))
    t.add_argument("--descricao", help="descrição em linguagem natural da ordem dos passos")
    t.add_argument("--sem-gravacao", action="store_true", help="gera rascunho só a partir da descrição")
    t.add_argument("--confirmar", action="store_true", help="promove o rascunho revisado")
    t.set_defaults(func=cmd_treinar)

    x = sub.add_parser("testar", help="dry run de uma tarefa com um PDF")
    x.add_argument("--tarefa", required=True)
    x.add_argument("--arquivo", required=True)
    x.add_argument("--enviar", action="store_true", help="envia de verdade (pede confirmação)")
    x.set_defaults(func=cmd_testar)

    r = sub.add_parser("executar", help="monitora a pasta ou processa um PDF")
    r.add_argument("--tarefa")
    r.add_argument("--arquivo")
    r.set_defaults(func=cmd_executar)

    ta = sub.add_parser("tarefa-agendada", help="registra/remove o início automático no logon (Windows)")
    ta.add_argument("--remover", action="store_true")
    ta.set_defaults(func=cmd_tarefa_agendada)

    g = sub.add_parser("registro", help="lista ou libera arquivos já processados")
    grupo = g.add_mutually_exclusive_group(required=True)
    grupo.add_argument("--listar", action="store_true")
    grupo.add_argument("--liberar", metavar="SHA_PREFIXO")
    g.set_defaults(func=cmd_registro)
    return p


def main(argv: list[str] | None = None) -> int:
    args = construir_parser().parse_args(argv)
    try:
        cfg = Configuracao.carregar(Path(args.config) if args.config else None)
    except (ErroConfiguracao, ErroPlaybook, OSError) as erro:
        print(f"Erro de configuração: {erro}", file=sys.stderr)
        return 2
    configurar_logs(cfg.nivel_log)
    _ajustar_navegador()
    try:
        return int(args.func(args, cfg) or 0)
    except (ViolacaoPolitica, ErroPlaybook, FileNotFoundError, ErroConfiguracao) as erro:
        print(f"Erro: {erro}", file=sys.stderr)
        log.error("erro: %s", erro)
        return 2
    except KeyboardInterrupt:
        print("Interrompido.")
        return 130


if __name__ == "__main__":
    raise SystemExit(main())

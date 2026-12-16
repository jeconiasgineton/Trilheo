"""Interface de linha de comando (multissistema).

  agente configurar                         cria agente.yaml, cadastra sistemas e a chave da API
  agente sistemas listar|adicionar|remover|senha
  agente validar-playbooks                  valida perfis/ e tarefas/ e a configuração local
  agente extrair --arquivo X.pdf            mostra os dados extraídos do PDF (sem navegador)
  agente treinar --sistema S --tarefa T     grava a tela do sistema S e gera rascunho
  agente treinar --tarefa T --confirmar     promove o rascunho revisado
  agente testar --tarefa T --arquivo X      dry run (não envia); --enviar envia após confirmação
  agente executar                           monitora a pasta; --tarefa T / --arquivo X para um PDF
  agente registro --listar | --liberar H    consulta/libera registros de arquivos processados
  agente tarefa-agendada [--remover]        início automático no logon (Windows)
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
from agente_trilheo.configuracao import (
    AMBIENTES,
    Configuracao,
    ErroConfiguracao,
    SistemaConfig,
    TarefaConfig,
    validar_url,
)
from agente_trilheo.documentos import MODELOS
from agente_trilheo.logs import configurar_logs
from agente_trilheo.mascaramento import mascarar_nome
from agente_trilheo.monitor import ArquivoPronto, calcular_sha256
from agente_trilheo.playbook import ErroPlaybook, carregar_todos
from agente_trilheo.politica import Politica, ViolacaoPolitica
from agente_trilheo.registro import RegistroProcessados

log = logging.getLogger("agente_trilheo.cli")
NOME_TAREFA_AGENDADA = "AgenteTrilheo"


def _ajustar_navegador() -> None:
    if "PLAYWRIGHT_BROWSERS_PATH" not in os.environ:
        empacotado = caminhos.pasta_navegadores_empacotados()
        if empacotado:
            os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(empacotado)


def _abrir_pdf_monitorado(politica: Politica, arquivo: str) -> Path:
    caminho = Path(arquivo).resolve()
    politica.exigir_leitura(caminho)  # o agente só lê a pasta monitorada
    if not caminho.is_file():
        raise FileNotFoundError(f"arquivo não encontrado: {caminho.name}")
    return caminho


def _exigir_sistema(cfg: Configuracao, nome: str):
    if nome not in cfg.sistemas:
        cadastrados = ", ".join(cfg.sistemas) or "nenhum"
        raise ErroConfiguracao(f"sistema '{nome}' não cadastrado (cadastrados: {cadastrados}). Use `agente sistemas adicionar`.")
    return cfg.sistemas[nome]


def _exigir_tarefa(cfg: Configuracao, nome: str) -> TarefaConfig:
    if nome not in cfg.tarefas:
        raise ErroConfiguracao(f"tarefa '{nome}' sem URL/sistema configurados. Rode `agente treinar --sistema S --tarefa {nome}`.")
    return cfg.tarefas[nome]


# ----------------------------------------------------------- sistemas (CRUD)
def _senha_configurada(nome: str) -> bool:
    try:
        segredos.senha_sistema(nome)
        return True
    except segredos.SegredoAusente:
        return False


def _cadastrar_sistema(cfg: Configuracao, nome: str | None = None) -> Configuracao:
    """Pergunta URL, usuário e senha e grava (URL/usuário no agente.yaml, senha no Credential Manager)."""
    nome = nome or input("Nome curto do sistema (ex.: trilheo-teste): ").strip()
    if not nome:
        raise ErroConfiguracao("nome do sistema é obrigatório")
    perfil = input(f"Perfil de playbook [{nome}]: ").strip() or nome
    url = validar_url(input("URL do sistema (ex.: https://...): ").strip())
    usuario = input("Usuário (login) de acesso: ").strip()
    ambiente = input("Ambiente (teste/producao) [teste]: ").strip() or "teste"
    if ambiente not in AMBIENTES:
        raise ErroConfiguracao("ambiente deve ser teste ou producao")
    senha = getpass.getpass("Senha (não aparece na tela, vai para o Credential Manager): ")
    if not senha:
        raise ErroConfiguracao("senha obrigatória")
    segredos.gravar_senha_sistema(nome, senha)
    novo = cfg.com_sistema(SistemaConfig(nome=nome, perfil=perfil, url=url, usuario=usuario, ambiente=ambiente))
    novo.salvar()
    print(f"Sistema '{nome}' cadastrado. Configuração: {novo.caminho}")
    return novo


def cmd_configurar(args: argparse.Namespace, cfg: Configuracao) -> int:
    if cfg.caminho and not cfg.caminho.exists():
        cfg.salvar()
        print(f"Arquivo de configuração criado: {cfg.caminho}")
    if not args.somente_chave_api:
        while input("\nCadastrar um sistema agora? [s/N]: ").strip().lower() in ("s", "sim"):
            cfg = _cadastrar_sistema(cfg)
    chave = getpass.getpass("Chave da API Anthropic (Enter para pular): ").strip()
    if chave:
        segredos.gravar_chave_anthropic(chave)
        print("Chave da Anthropic gravada no Credential Manager.")
    return 0


def cmd_sistemas(args: argparse.Namespace, cfg: Configuracao) -> int:
    if args.acao == "listar":
        if not cfg.sistemas:
            print("Nenhum sistema cadastrado. Use: agente sistemas adicionar")
        for s in cfg.sistemas.values():
            senha = "configurada" if _senha_configurada(s.nome) else "AUSENTE"
            print(f"{s.nome}: perfil={s.perfil} url={s.url} usuario={s.usuario or '-'} ambiente={s.ambiente} senha={senha}")
        return 0
    if args.acao == "adicionar":
        if args.nome and args.url:
            validar_url(args.url)
            senha = getpass.getpass("Senha: ")
            if not senha:
                raise ErroConfiguracao("senha obrigatória")
            segredos.gravar_senha_sistema(args.nome, senha)
            cfg.com_sistema(SistemaConfig(args.nome, args.perfil or args.nome, args.url, args.usuario or "", args.ambiente or "teste")).salvar()
            print(f"Sistema '{args.nome}' cadastrado.")
        else:
            _cadastrar_sistema(cfg, args.nome)
        return 0
    if args.acao == "remover":
        _exigir_sistema(cfg, args.nome)
        cfg.sem_sistema(args.nome).salvar()
        segredos.remover_senha_sistema(args.nome)
        print(f"Sistema '{args.nome}' removido (e tarefas ligadas a ele). Nada foi apagado dos PDFs.")
        return 0
    if args.acao == "senha":
        _exigir_sistema(cfg, args.nome)
        senha = getpass.getpass(f"Nova senha de '{args.nome}': ")
        if not senha:
            raise ErroConfiguracao("senha obrigatória")
        segredos.gravar_senha_sistema(args.nome, senha)
        print("Senha atualizada no Credential Manager.")
        return 0
    return 2


# ------------------------------------------------------------- playbooks
def cmd_validar(args: argparse.Namespace, cfg: Configuracao) -> int:
    perfis, tarefas = carregar_todos(cfg.pasta_playbooks)
    print(f"Perfis: {', '.join(perfis) or '(nenhum)'}")
    for t in tarefas.values():
        pend = t.passos_pendentes()
        estado = "CONFIRMADA" if t.confirmada else f"pendente ({len(pend)} passo(s) a confirmar)"
        ligada = cfg.tarefas.get(t.nome)
        destino = f"sistema={ligada.sistema} url={ligada.url}" if ligada else "SEM sistema/URL configurados"
        print(f"Tarefa {t.nome} (perfil {t.perfil}): {len(t.passos)} passo(s), {estado}; {destino}")
    for s in cfg.sistemas.values():
        if s.perfil not in perfis:
            print(f"AVISO: sistema '{s.nome}' usa perfil '{s.perfil}', que não existe em perfis/")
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


# -------------------------------------------------------------- treinar
def cmd_treinar(args: argparse.Namespace, cfg: Configuracao) -> int:
    from agente_trilheo.treinamento import conversor, linguagem, rascunho
    from agente_trilheo.treinamento.sessao_treino import gravar_sessao

    perfis, _ = carregar_todos(cfg.pasta_playbooks)
    pasta_tarefas = cfg.pasta_playbooks / "tarefas"

    if args.confirmar:
        origem = rascunho.caminho_rascunho(pasta_tarefas, args.tarefa)
        if not origem.exists():
            print(f"Rascunho não encontrado: {origem}. Rode `agente treinar --sistema S --tarefa {args.tarefa}` antes.", file=sys.stderr)
            return 2
        final = rascunho.promover(origem, perfis)
        print(f"Tarefa confirmada: {final}")
        return 0

    sistema = _exigir_sistema(cfg, args.sistema)
    if sistema.perfil not in perfis:
        raise ErroPlaybook(f"perfil '{sistema.perfil}' do sistema '{sistema.nome}' não existe em perfis/")
    politica = Politica(cfg)
    ja = cfg.tarefas.get(args.tarefa)
    url_tela = validar_url(args.url) if args.url else (ja.url if ja and ja.sistema == sistema.nome else sistema.url)

    amostra = None
    if args.arquivo:
        caminho = _abrir_pdf_monitorado(politica, args.arquivo)
        modelo = MODELOS[args.modelo]
        amostra = modelo.contexto(modelo.extrair(caminho))
        print(f"PDF de amostra lido: {caminho.name} (valores iguais viram placeholders)")

    eventos = []
    if not args.sem_gravacao:
        eventos = asyncio.run(gravar_sessao(politica, url_tela, visivel=cfg.navegador_visivel))
        print(f"{len(eventos)} evento(s) gravado(s).")
    if not eventos and not args.descricao:
        print("Nada a treinar: grave ações (sem --sem-gravacao) ou informe --descricao.", file=sys.stderr)
        return 2

    passos = conversor.converter(eventos, amostra=amostra, url_tela=url_tela)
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

    # A tela de destino passa a ficar na configuração local desta tarefa.
    cfg = cfg.com_tarefa(TarefaConfig(nome=args.tarefa, sistema=sistema.nome, url=url_tela))
    cfg.salvar()

    dados = rascunho.montar_tarefa(
        args.tarefa, sistema.perfil, passos, modelo_documento=args.modelo, descricao=args.descricao
    )
    caminho = rascunho.escrever_rascunho(rascunho.caminho_rascunho(pasta_tarefas, args.tarefa), dados)
    try:
        tarefa = rascunho.validar_rascunho(caminho, perfis)
        print(f"Rascunho válido com {len(tarefa.passos)} passo(s): {caminho}")
    except ErroPlaybook as erro:
        print(f"Rascunho salvo, mas com erro de validação: {erro}", file=sys.stderr)
    print(f"Tela de destino salva na configuração: {url_tela}\n"
          "Próximos passos:\n"
          f"  1. Revise {caminho.name}: ajuste seletores, valores e verificações.\n"
          "  2. Troque o status de cada passo de a_confirmar para confirmado.\n"
          f"  3. Rode: agente treinar --tarefa {args.tarefa} --confirmar")
    return 0


# --------------------------------------------------------- testar / executar
def cmd_testar(args: argparse.Namespace, cfg: Configuracao) -> int:
    return _rodar_tarefa(args, cfg, enviar=args.enviar)


def _rodar_tarefa(args: argparse.Namespace, cfg: Configuracao, enviar: bool) -> int:
    from agente_trilheo.servico.execucao import executar_com_navegador

    perfis, tarefas = carregar_todos(cfg.pasta_playbooks)
    if args.tarefa not in tarefas:
        print(f"Tarefa '{args.tarefa}' não encontrada em tarefas/.", file=sys.stderr)
        return 2
    tarefa = tarefas[args.tarefa]
    ligada = _exigir_tarefa(cfg, args.tarefa)
    sistema = _exigir_sistema(cfg, ligada.sistema)
    politica = Politica(cfg)

    if enviar:
        print(f"ATENÇÃO: envio no sistema '{sistema.nome}' ({sistema.ambiente}) em {ligada.url}")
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

    resultado = asyncio.run(executar_com_navegador(
        tarefa, perfis[tarefa.perfil], sistema, ligada.url, contexto, cfg, politica, enviar=enviar,
    ))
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

    perfis, tarefas = carregar_todos(cfg.pasta_playbooks)
    if tarefa_unica:
        if tarefa_unica not in tarefas:
            raise ErroPlaybook(f"tarefa '{tarefa_unica}' não encontrada")
        tarefas = {tarefa_unica: tarefas[tarefa_unica]}
    politica = Politica(cfg)
    return Processador(cfg, politica, registro, perfis, tarefas, executar_com_navegador), politica


def _executar_um_arquivo(args: argparse.Namespace, cfg: Configuracao) -> int:
    politica = Politica(cfg)
    pdf = _abrir_pdf_monitorado(politica, args.arquivo)
    with RegistroProcessados() as registro:
        processador, _ = _montar_processador(cfg, registro, args.tarefa)
        arq = ArquivoPronto(caminho=pdf, sha256=calcular_sha256(pdf), tamanho=pdf.stat().st_size)
        resultado = asyncio.run(processador.processar(arq))
    print(f"{resultado.arquivo}: {resultado.status} {resultado.motivo}".strip())
    return 0 if resultado.status in ("concluido", "duplicado", "ignorado", "pendente") else 1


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


def cmd_registro(args: argparse.Namespace, cfg: Configuracao) -> int:
    with RegistroProcessados() as registro:
        if args.liberar:
            n = registro.liberar(args.liberar)
            print(f"{n} registro(s) liberado(s). Confira no sistema antes de reprocessar.")
            return 0
        for r in registro.listar():
            print(f"{r.atualizado_em}  {r.status:12} {r.nome}  {r.sha256[:12]}  {r.motivo or ''}")
    return 0


def cmd_tarefa_agendada(args: argparse.Namespace, cfg: Configuracao) -> int:
    """Registra/remove a tarefa do Windows que inicia o monitor no logon do usuário."""
    if sys.platform != "win32":
        print("tarefa-agendada só funciona no Windows.", file=sys.stderr)
        return 2
    import subprocess

    if args.remover:
        return subprocess.run(["schtasks", "/Delete", "/F", "/TN", NOME_TAREFA_AGENDADA], check=False).returncode

    comando = [sys.executable] if getattr(sys, "frozen", False) else [sys.executable, "-m", "agente_trilheo"]
    if args.config:
        comando += ["--config", str(Path(args.config).resolve())]
    comando.append("executar")
    tr = subprocess.list2cmdline(comando)
    resultado = subprocess.run(
        ["schtasks", "/Create", "/F", "/SC", "ONLOGON", "/TN", NOME_TAREFA_AGENDADA, "/TR", tr, "/RL", "LIMITED"],
        check=False,
    )
    if resultado.returncode == 0:
        print(f"Tarefa '{NOME_TAREFA_AGENDADA}' registrada: o monitor inicia no logon.")
    return resultado.returncode


# ---------------------------------------------------------------- parser
def construir_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="agente", description="Agente Trilheo (multissistema)")
    p.add_argument("--config", help="caminho do agente.yaml (padrão: %%APPDATA%%\\AgenteTrilheo\\agente.yaml)")
    sub = p.add_subparsers(dest="comando", required=True)

    c = sub.add_parser("configurar", help="cria a configuração, cadastra sistemas e a chave da API")
    c.add_argument("--somente-chave-api", action="store_true")
    c.set_defaults(func=cmd_configurar)

    s = sub.add_parser("sistemas", help="gerencia os sistemas que o agente acessa")
    s.add_argument("acao", choices=["listar", "adicionar", "remover", "senha"])
    s.add_argument("--nome")
    s.add_argument("--perfil")
    s.add_argument("--url")
    s.add_argument("--usuario")
    s.add_argument("--ambiente", choices=list(AMBIENTES))
    s.set_defaults(func=cmd_sistemas)

    v = sub.add_parser("validar-playbooks", help="valida perfis, tarefas e configuração local")
    v.set_defaults(func=cmd_validar)

    e = sub.add_parser("extrair", help="mostra dados extraídos de um PDF")
    e.add_argument("--arquivo", required=True)
    e.add_argument("--modelo", default="checklist_carga_descarga", choices=sorted(MODELOS))
    e.set_defaults(func=cmd_extrair)

    t = sub.add_parser("treinar", help="grava a tela de um sistema e gera rascunho de tarefa")
    t.add_argument("--sistema", help="sistema cadastrado (agente sistemas listar)")
    t.add_argument("--tarefa", required=True)
    t.add_argument("--url", help="tela do formulário (salva na configuração desta tarefa)")
    t.add_argument("--arquivo", help="PDF de amostra: valores iguais viram placeholders")
    t.add_argument("--modelo", default="checklist_carga_descarga", choices=sorted(MODELOS))
    t.add_argument("--descricao", help="descrição em linguagem natural da ordem dos passos")
    t.add_argument("--sem-gravacao", action="store_true")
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

    g = sub.add_parser("registro", help="lista ou libera arquivos já processados")
    grupo = g.add_mutually_exclusive_group(required=True)
    grupo.add_argument("--listar", action="store_true")
    grupo.add_argument("--liberar", metavar="SHA_PREFIXO")
    g.set_defaults(func=cmd_registro)

    ta = sub.add_parser("tarefa-agendada", help="início automático no logon (Windows)")
    ta.add_argument("--remover", action="store_true")
    ta.set_defaults(func=cmd_tarefa_agendada)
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

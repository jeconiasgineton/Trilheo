"""Fluxo completo de um PDF: valida, executa no Trilheo, anexa o original e move para o destino final."""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from fnmatch import fnmatch

from agente_trilheo.configuracao import Configuracao
from agente_trilheo.documentos import MODELOS, ErroExtracao, ErroValidacao
from agente_trilheo.mascaramento import mascarar_nome
from agente_trilheo.monitor import ArquivoPronto
from agente_trilheo.navegador.executor import ResultadoExecucao
from agente_trilheo.playbook.modelos import Perfil, Tarefa
from agente_trilheo.politica import Politica
from agente_trilheo.registro import (
    STATUS_CONCLUIDO,
    STATUS_ERRO,
    STATUS_IGNORADO,
    RegistroProcessados,
)
from agente_trilheo.servico.arquivos import mover_arquivo

log = logging.getLogger("agente_trilheo.processador")

ExecutorFn = Callable[..., Awaitable[ResultadoExecucao]]


@dataclass(frozen=True)
class Resultado:
    arquivo: str
    status: str  # concluido | erro | ignorado | duplicado
    motivo: str = ""
    destino: str = ""


class AmbiguidadeTarefa(Exception):
    pass


class Processador:
    def __init__(
        self,
        cfg: Configuracao,
        politica: Politica,
        registro: RegistroProcessados,
        perfis: dict[str, Perfil],
        tarefas: dict[str, Tarefa],
        executor: ExecutorFn,
    ) -> None:
        self._cfg = cfg
        self._politica = politica
        self._registro = registro
        self._perfis = perfis
        self._tarefas = tarefas
        self._executor = executor

    def _tarefa_para(self, nome_arquivo: str) -> Tarefa | None:
        candidatas = sorted(
            (t for t in self._tarefas.values() if fnmatch(nome_arquivo.lower(), t.padrao_nome.lower())),
            key=lambda t: t.nome,
        )
        if len(candidatas) > 1:
            raise AmbiguidadeTarefa("mais de uma tarefa corresponde a " + nome_arquivo + ": " + ", ".join(t.nome for t in candidatas))
        return candidatas[0] if candidatas else None

    async def processar(self, arq: ArquivoPronto) -> Resultado:
        nome = arq.caminho.name
        ja = self._registro.ja_registrado(arq.sha256)
        if ja is not None:
            log.info("arquivo %s já registrado como '%s' (%s); não será reprocessado", nome, ja.status, ja.atualizado_em)
            return Resultado(nome, "duplicado", f"já registrado: {ja.status}")

        try:
            tarefa = self._tarefa_para(nome)
        except AmbiguidadeTarefa as erro:
            self._registro.registrar_ignorado(arq.sha256, nome, str(arq.caminho), str(erro))
            log.warning("arquivo %s ignorado: %s", nome, erro)
            return Resultado(nome, STATUS_IGNORADO, str(erro))
        if tarefa is None:
            self._registro.registrar_ignorado(arq.sha256, nome, str(arq.caminho), "sem tarefa correspondente")
            log.info("arquivo %s ignorado: nenhuma tarefa corresponde ao padrão", nome)
            return Resultado(nome, STATUS_IGNORADO, "sem tarefa correspondente")
        if not tarefa.confirmada:
            # Não é erro do arquivo: o PDF fica no lugar e NÃO é registrado, para ser processado após a confirmação.
            pendentes = ", ".join(tarefa.passos_pendentes())
            log.warning("tarefa %s não confirmada (passos: %s); %s aguarda", tarefa.nome, pendentes, nome)
            return Resultado(nome, "pendente", f"tarefa não confirmada ({pendentes})")

        # Configuração local: a tarefa precisa estar ligada a um sistema cadastrado com perfil compatível.
        tcfg = self._cfg.tarefas.get(tarefa.nome)
        scfg = self._cfg.sistemas.get(tcfg.sistema) if tcfg else None
        if tcfg is None or scfg is None:
            log.warning("tarefa %s sem sistema/URL configurados; %s aguarda (agente treinar ou sistemas adicionar)", tarefa.nome, nome)
            return Resultado(nome, "pendente", "tarefa sem sistema/URL configurados")
        if scfg.perfil != tarefa.perfil or tarefa.perfil not in self._perfis:
            log.warning("sistema '%s' usa perfil '%s', tarefa exige '%s'", scfg.nome, scfg.perfil, tarefa.perfil)
            return Resultado(nome, "pendente", f"perfil incompatível: sistema={scfg.perfil} tarefa={tarefa.perfil}")

        self._registro.iniciar(arq.sha256, nome, str(arq.caminho), tarefa.nome)
        modelo = MODELOS.get(tarefa.modelo_documento)
        if modelo is None:
            return self._falhar(arq, tarefa, f"modelo de documento desconhecido: {tarefa.modelo_documento}")

        # 1) Extração e validação. Campo faltando = não envia.
        try:
            dados = modelo.extrair(arq.caminho)
            faltando = modelo.validar(dados)
            if faltando:
                raise ErroValidacao(faltando)
        except ErroExtracao as erro:
            return self._falhar(arq, tarefa, f"extração: {erro}")
        except ErroValidacao as erro:
            return self._falhar(arq, tarefa, str(erro))
        for aviso in getattr(dados, "avisos", []):
            log.warning("aviso de extração em %s: %s", nome, aviso)

        contexto = modelo.contexto(dados)
        pdf = contexto["pdf"]
        log.info(
            "extraído %s: motorista=%s placa=%s data=%s situacao=%s itens=%d",
            nome, mascarar_nome(pdf["motorista"] or ""), pdf["placa"], pdf["data"], pdf["situacao"], len(pdf["itens"]),
        )

        # 2) Execução com no máximo cfg.tentativas tentativas.
        perfil = self._perfis[tarefa.perfil]
        resultado: ResultadoExecucao | None = None
        erro_final = ""
        for tentativa in range(1, self._cfg.tentativas + 1):
            try:
                resultado = await self._executor(
                    tarefa, perfil, scfg, tcfg.url, contexto, self._cfg, self._politica, enviar=True
                )
            except Exception as erro:  # noqa: BLE001 - qualquer falha entra no fluxo de erro
                resultado = ResultadoExecucao(sucesso=False, erro=f"{type(erro).__name__}: {erro}")
            if resultado.sucesso:
                break
            erro_final = resultado.erro or "falha desconhecida"
            log.warning("tentativa %d/%d falhou para %s: %s", tentativa, self._cfg.tentativas, nome, erro_final)
            if resultado.enviado:
                # O envio pode ter acontecido: tentar de novo duplicaria o formulário no Trilheo.
                log.error("%s: envio já realizado; nova tentativa suspensa para evitar duplicidade", nome)
                break

        if resultado is not None and resultado.sucesso:
            destino = self._concluir(arq, tarefa)
            log.info("concluído %s na tarefa %s", nome, tarefa.nome)
            return Resultado(nome, STATUS_CONCLUIDO, "", str(destino) if destino else "")

        motivo = erro_final
        if resultado is not None and resultado.enviado:
            motivo += " | envio pode ter ocorrido: conferir no Trilheo antes de reenviar"
        return self._falhar(arq, tarefa, motivo)

    def _concluir(self, arq: ArquivoPronto, tarefa: Tarefa):
        self._registro.finalizar(arq.sha256, STATUS_CONCLUIDO, None)
        if not self._cfg.mover_processados:
            return None
        return mover_arquivo(self._politica, arq.caminho, self._cfg.pasta_processados)

    def _falhar(self, arq: ArquivoPronto, tarefa: Tarefa, motivo: str) -> Resultado:
        self._registro.finalizar(arq.sha256, STATUS_ERRO, motivo)
        destino = ""
        try:
            destino = str(mover_arquivo(self._politica, arq.caminho, self._cfg.pasta_erro))
        except Exception as erro:  # noqa: BLE001 - não pode derrubar o monitor
            log.error("não foi possível mover %s para _erro: %s", arq.caminho.name, erro)
        log.error("erro em %s (tarefa %s): %s", arq.caminho.name, tarefa.nome, motivo)
        return Resultado(arq.caminho.name, STATUS_ERRO, motivo, destino)

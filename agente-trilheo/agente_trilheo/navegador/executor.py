"""Executa os passos de uma tarefa confirmada. É o 'loop' determinístico do agente:
o playbook dita a ordem; o Claude entra apenas em tarefas de linguagem natural e recuperação."""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from playwright.async_api import Page

from agente_trilheo.navegador.alvos import localizar_alvo
from agente_trilheo.playbook.modelos import Passo, Sistema, Tarefa, Verificacao
from agente_trilheo.playbook.valores import buscar_caminho, resolver, resolver_alvo, resolver_texto
from agente_trilheo.politica import Politica

log = logging.getLogger("agente_trilheo.executor")


class FalhaPasso(Exception):
    pass


class TarefaNaoConfirmada(Exception):
    pass


@dataclass
class PassoExecutado:
    id: str
    acao: str
    status: str  # ok | suprimido | falhou
    detalhe: str = ""


@dataclass
class ResultadoExecucao:
    sucesso: bool
    passos: list[PassoExecutado] = field(default_factory=list)
    erro: str | None = None
    enviado: bool = False


def _verdadeiro(valor: Any) -> bool:
    if isinstance(valor, bool):
        return valor
    return str(valor).strip().lower() in ("true", "1", "sim", "x", "yes")


class ExecutorTarefa:
    def __init__(
        self,
        pagina: Page,
        tarefa: Tarefa,
        sistema: Sistema,
        contexto: dict[str, Any],
        politica: Politica,
        *,
        enviar: bool,
        obter_segredo: Callable[[str], str],
        timeout_ms: int = 10_000,
    ) -> None:
        self._pagina = pagina
        self._tarefa = tarefa
        self._sistema = sistema
        self._contexto = contexto
        self._politica = politica
        self._enviar = enviar
        self._segredo = obter_segredo
        self._timeout = timeout_ms

    # ------------------------------------------------------------------ API
    async def executar(self) -> ResultadoExecucao:
        if not self._tarefa.confirmada:
            raise TarefaNaoConfirmada(
                "tarefa não confirmada; passos pendentes: " + ", ".join(self._tarefa.passos_pendentes())
            )
        self._politica.exigir_dominio(self._tarefa.destino_url)
        if self._enviar:
            self._politica.exigir_envio(self._tarefa.ambiente)

        resultado = ResultadoExecucao(sucesso=False)
        try:
            for passo in self._tarefa.passos:
                for extra in self._expandir(passo):
                    ctx = {**self._contexto, **extra}
                    if passo.envio and not self._enviar:
                        resultado.passos.append(PassoExecutado(passo.id, passo.acao, "suprimido", "modo testar: envio não realizado"))
                        log.info("passo %s suprimido (modo testar, sem envio)", passo.id)
                        continue
                    detalhe = await self._passo(passo, ctx)
                    resultado.passos.append(PassoExecutado(passo.id, passo.acao, "ok", detalhe))
                    if passo.envio:
                        resultado.enviado = True
            if resultado.enviado:
                await self._verificar(self._tarefa.sucesso, self._contexto, "sucesso da tarefa")
            else:
                # Dry run: nada foi salvo, então não há confirmação de sucesso a conferir.
                log.info("dry run concluído: verificação de sucesso não aplicável (nada enviado)")
            resultado.sucesso = True
        except Exception as erro:  # registrado e devolvido ao chamador; nada é apagado
            resultado.erro = str(erro) or erro.__class__.__name__
            resultado.passos.append(PassoExecutado("-", "erro", "falhou", resultado.erro))
            log.error("falha na tarefa %s: %s", self._tarefa.nome, resultado.erro)
        return resultado

    # ------------------------------------------------------------ internos
    def _expandir(self, passo: Passo) -> list[dict[str, Any]]:
        if not passo.para_cada:
            return [{}]
        lista = buscar_caminho(self._contexto, passo.para_cada)
        return [{"item": item} for item in lista]

    async def _passo(self, passo: Passo, ctx: dict[str, Any]) -> str:
        valor = resolver(passo.valor, ctx, self._segredo) if passo.valor is not None else None
        alvo = resolver_alvo(passo.alvo, ctx)
        url = resolver_texto(passo.url, ctx)
        pagina = self._pagina
        t = self._timeout
        detalhe = ""
        try:
            if passo.acao == "navegar":
                self._politica.exigir_dominio(url)
                await pagina.goto(url, wait_until="domcontentloaded", timeout=t * 3)
                detalhe = f"navegou para {url.split('?')[0]}"
            elif passo.acao == "preencher":
                loc, _ = await localizar_alvo(pagina, alvo, t)
                await loc.fill(str(valor), timeout=t)
                detalhe = f"preenchido: {self._para_log(passo, valor)}"
            elif passo.acao == "clicar":
                loc, _ = await localizar_alvo(pagina, alvo, t)
                await loc.click(timeout=t)
                detalhe = "clique realizado"
            elif passo.acao == "marcar":
                loc, _ = await localizar_alvo(pagina, alvo, t)
                if _verdadeiro(valor):
                    await loc.check(timeout=t)
                else:
                    await loc.uncheck(timeout=t)
                detalhe = f"marcado={_verdadeiro(valor)}"
            elif passo.acao == "selecionar":
                loc, _ = await localizar_alvo(pagina, alvo, t)
                try:
                    await loc.select_option(label=str(valor), timeout=t)
                except Exception:
                    await loc.select_option(value=str(valor), timeout=t)
                detalhe = f"selecionado: {valor}"
            elif passo.acao == "anexar_arquivo":
                caminho = Path(str(valor))
                self._politica.exigir_leitura(caminho)
                await self._anexar(alvo, caminho)
                detalhe = f"arquivo anexado: {caminho.name}"
            elif passo.acao == "aguardar":
                if alvo is not None:
                    await localizar_alvo(pagina, alvo, t)
                    detalhe = "elemento visível"
                else:
                    ms = int(valor or 1000)
                    await pagina.wait_for_timeout(ms)
                    detalhe = f"aguardou {ms} ms"
            elif passo.acao == "verificar":
                detalhe = "verificado"
            else:
                raise FalhaPasso(f"ação não suportada: {passo.acao}")
        except FalhaPasso:
            raise
        except Exception as erro:
            raise FalhaPasso(f"passo '{passo.id}' ({passo.acao}) falhou: {erro.__class__.__name__}: {_resumo(erro)}") from erro

        await self._verificar(passo.verificacao, ctx, f"passo '{passo.id}'")
        log.info("passo %s (%s) ok: %s", passo.id, passo.acao, detalhe)
        return detalhe

    async def _anexar(self, alvo, caminho: Path) -> None:
        loc, _ = await localizar_alvo(self._pagina, alvo, self._timeout, visivel=False)
        tag = await loc.evaluate("e => e.tagName + ':' + (e.type || '')")
        if tag == "INPUT:file":
            await loc.set_input_files(str(caminho), timeout=self._timeout)
            return
        async with self._pagina.expect_file_chooser(timeout=self._timeout) as escolha:
            await loc.click(timeout=self._timeout)
        arquivo = await escolha.value
        await arquivo.set_files(str(caminho))

    async def _verificar(self, verificacao: Verificacao, ctx: dict[str, Any], onde: str) -> None:
        if verificacao.tipo == "nenhuma":
            return
        esperado = resolver_texto(verificacao.valor, ctx, self._segredo)
        pagina = self._pagina
        t = self._timeout
        try:
            if verificacao.tipo == "texto":
                await pagina.get_by_text(esperado).first.wait_for(state="visible", timeout=t)
            elif verificacao.tipo == "visivel":
                await localizar_alvo(pagina, resolver_alvo(verificacao.alvo, ctx), t)
            elif verificacao.tipo == "url_contem":
                await pagina.wait_for_url(lambda u: esperado in u, timeout=t)
            elif verificacao.tipo == "valor":
                loc, _ = await localizar_alvo(pagina, resolver_alvo(verificacao.alvo, ctx), t)
                atual = await loc.input_value(timeout=t)
                if atual.strip() != esperado.strip():
                    raise FalhaPasso(f"valor divergente em {onde}")
            elif verificacao.tipo == "marcado":
                loc, _ = await localizar_alvo(pagina, resolver_alvo(verificacao.alvo, ctx), t)
                if await loc.is_checked(timeout=t) != _verdadeiro(esperado):
                    raise FalhaPasso(f"estado marcado divergente em {onde}")
        except FalhaPasso:
            raise
        except Exception as erro:
            raise FalhaPasso(f"verificação falhou em {onde} ({verificacao.tipo}): {erro.__class__.__name__}") from erro

    def _para_log(self, passo: Passo, valor: Any) -> str:
        """Nunca registra segredo; arquivo aparece só pelo nome."""
        if isinstance(passo.valor, str) and "{segredo." in passo.valor:
            return "<segredo>"
        if passo.acao == "anexar_arquivo":
            return Path(str(valor)).name
        return str(valor)


def _resumo(erro: Exception) -> str:
    texto = str(erro).strip().splitlines()
    return (texto[0] if texto else "")[:200]

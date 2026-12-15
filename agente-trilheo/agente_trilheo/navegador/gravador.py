"""Gravador do modo de treinamento: registra cliques, preenchimentos, seleções e uploads feitos
pelo usuário no navegador. Senhas nunca são gravadas com valor."""

from __future__ import annotations

import json
import logging
from dataclasses import asdict, dataclass, field
from typing import Any

from playwright.async_api import BrowserContext, Page

log = logging.getLogger("agente_trilheo.gravador")

# Script injetado em toda página. Envia eventos via window.agenteEvento (função exposta pelo Python).
SCRIPT_GRAVACAO = r"""
(() => {
  if (window.__agenteGravando) return;
  window.__agenteGravando = true;
  const enviar = (ev) => {
    try { window.agenteEvento(JSON.stringify(ev)).catch(() => {}); } catch (e) {}
  };
  const textoDe = (el) => (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const rotuloDe = (el) => {
    if (el.labels && el.labels.length) return el.labels[0].innerText.trim();
    const lb = el.closest('label');
    if (lb) return lb.innerText.trim();
    const ids = el.getAttribute('aria-labelledby');
    if (ids) { const t = document.getElementById(ids.split(' ')[0]); if (t) return t.innerText.trim(); }
    return null;
  };
  const papelDe = (el) => {
    const r = el.getAttribute('role'); if (r) return r;
    const tag = el.tagName.toLowerCase();
    if (tag === 'button') return 'button';
    if (tag === 'a' && el.href) return 'link';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      const ty = (el.type || 'text').toLowerCase();
      if (ty === 'checkbox') return 'checkbox';
      if (ty === 'radio') return 'radio';
      if (ty === 'button' || ty === 'submit' || ty === 'reset') return 'button';
      if (ty === 'file') return null;
      if (ty === 'number') return 'spinbutton';
      if (ty === 'range') return 'slider';
      return 'textbox';
    }
    return null;
  };
  const nomeDe = (el) => el.getAttribute('aria-label') || rotuloDe(el)
    || (['button', 'a'].includes(el.tagName.toLowerCase()) ? textoDe(el) : null)
    || el.getAttribute('title') || null;
  const cssDe = (el) => {
    if (el.id) return '#' + CSS.escape(el.id);
    const partes = []; let atual = el;
    while (atual && atual.nodeType === 1 && atual !== document.body && partes.length < 6) {
      let seg = atual.tagName.toLowerCase();
      const pai = atual.parentElement;
      if (pai) {
        const mesmos = Array.from(pai.children).filter(c => c.tagName === atual.tagName);
        if (mesmos.length > 1) seg += ':nth-of-type(' + (mesmos.indexOf(atual) + 1) + ')';
      }
      partes.unshift(seg); atual = pai;
    }
    return partes.join(' > ');
  };
  const descrever = (el) => ({
    testid: el.getAttribute('data-testid'),
    papel: papelDe(el),
    nome: nomeDe(el),
    rotulo: rotuloDe(el),
    texto: ['button', 'a', 'label'].includes(el.tagName.toLowerCase()) ? textoDe(el) : null,
    placeholder: el.getAttribute('placeholder'),
    css: cssDe(el),
    tag: el.tagName.toLowerCase(),
    tipo_campo: (el.type || '').toLowerCase(),
    name: el.getAttribute('name'),
  });
  const ehArquivo = (el) => el.tagName === 'INPUT' && (el.type || '').toLowerCase() === 'file';
  const ehBotaoDeArquivo = (el) => {
    const lb = el.closest('label');
    if (lb && lb.control && lb.control.type === 'file') return true;
    return /escolher arquivo|choose file|selecionar arquivo/i.test(textoDe(el));
  };
  const ehCampo = (el) => {
    const tag = el.tagName;
    if (tag === 'SELECT' || tag === 'TEXTAREA') return true;
    if (tag === 'INPUT') return !['button', 'submit', 'reset', 'image'].includes((el.type || '').toLowerCase());
    return false;
  };

  document.addEventListener('click', (e) => {
    const alvo = e.target.closest('button,a,input,label,[role],[data-testid],select,textarea') || e.target;
    if (ehCampo(alvo) || ehArquivo(alvo) || ehBotaoDeArquivo(alvo)) return;
    enviar({ tipo: 'clique', alvo: descrever(alvo) });
  }, true);

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (ehArquivo(el)) {
      const nomes = Array.from(el.files || []).map(f => f.name).join(', ');
      enviar({ tipo: 'arquivo', alvo: descrever(el), valor: nomes });
      return;
    }
    if (el.tagName === 'SELECT') {
      const opt = el.options[el.selectedIndex];
      enviar({ tipo: 'selecionar', alvo: descrever(el), valor: opt ? opt.text.trim() : el.value });
      return;
    }
    if (el.tagName === 'INPUT' && ['checkbox', 'radio'].includes((el.type || '').toLowerCase())) {
      enviar({ tipo: 'marcar', alvo: descrever(el), marcado: el.checked });
      return;
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      const sensivel = (el.type || '').toLowerCase() === 'password';
      enviar({ tipo: 'preencher', alvo: descrever(el), valor: sensivel ? null : el.value, sensivel });
    }
  }, true);
})();
"""


@dataclass
class EventoGravado:
    tipo: str  # clique | preencher | marcar | selecionar | arquivo | navegacao
    alvo: dict[str, Any] | None = None
    valor: str | None = None
    marcado: bool | None = None
    sensivel: bool = False
    url: str | None = None


@dataclass
class Gravador:
    eventos: list[EventoGravado] = field(default_factory=list)
    _ativo: bool = False

    async def iniciar(self, contexto: BrowserContext, pagina: Page) -> None:
        await contexto.expose_function("agenteEvento", self._receber)
        await contexto.add_init_script(SCRIPT_GRAVACAO)
        pagina.on("framenavigated", self._navegou)
        self._ativo = True
        # A página atual também precisa do script (o init_script só vale para cargas futuras).
        await pagina.evaluate(SCRIPT_GRAVACAO)

    def parar(self) -> None:
        self._ativo = False

    async def _receber(self, payload: str) -> None:
        if not self._ativo:
            return
        dados = json.loads(payload)
        evento = EventoGravado(
            tipo=dados["tipo"],
            alvo=dados.get("alvo"),
            valor=dados.get("valor"),
            marcado=dados.get("marcado"),
            sensivel=bool(dados.get("sensivel", False)),
        )
        if evento.sensivel:
            evento.valor = None  # senha: nunca armazenada
        self.eventos.append(evento)
        log.info("evento gravado: %s", evento.tipo)

    def _navegou(self, frame) -> None:
        if not self._ativo:
            return
        pagina_principal = frame.page.main_frame
        if frame is pagina_principal and frame.url and frame.url != "about:blank":
            ultimo = self.eventos[-1] if self.eventos else None
            if not (ultimo and ultimo.tipo == "navegacao" and ultimo.url == frame.url):
                self.eventos.append(EventoGravado(tipo="navegacao", url=frame.url))

    def exportar(self) -> list[dict[str, Any]]:
        return [asdict(e) for e in self.eventos]

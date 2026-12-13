# Plano visual do quadro de workflow

Status: **proposta, aguardando aprovação**. Nenhuma linha de código foi alterada.

Referências observadas: Pipefy (Kanban) e ClickUp (visão de lista no celular). Usamos os padrões, não a identidade visual deles.

## Diagnóstico do estado atual

- Tema neutro do shadcn: preto e branco, sem cor de marca (`app/globals.css`).
- Colunas em `bg-muted/40`, cards em `bg-card`, título + bolinha de alerta. Não há etiqueta de alerta com texto, nem indicação de tempo parado.
- `WorkflowStage.color` existe no banco, é salvo no editor e chega ao quadro (`board-client.tsx`, tipo `color`), mas não é renderizado.
- "Novo caso" fica numa linha de formulário no topo, não como ação principal.
- Estado vazio das colunas é só "Nenhum caso aqui.".
- Colunas com `w-64` e rolagem horizontal são apertadas em celular, sem alternativa de lista.

## Fase 1 — Cor de marca

**Objetivo:** dar uma cor principal ao produto, usada em ações e destaques.

**Mudanças**
- Definir `--primary` (e `--accent` se necessário) em `app/globals.css`, nos temas claro e escuro, com contraste AA sobre `--primary-foreground`.
- Conferir os usos de `bg-primary` e `text-primary` já existentes (botões, badge de avisos não lidos, link "Marcar como lidos").

**Arquivos:** `app/globals.css`.
**Migração:** não.
**Decisão necessária:** qual cor (hex) você quer como marca.
**Aceite:** `tsc` limpo; capturas de tela claro e escuro sem texto ilegível; nenhuma tela quebrada.

## Fase 2 — Cabeçalho das colunas

**Objetivo:** cada etapa com identidade própria e ação principal visível.

**Mudanças**
- Faixa superior de 3 px em `stage.color` no cabeçalho de cada coluna. Se a etapa não tiver cor, usar a cor neutra atual.
- Manter o contador de casos no cabeçalho.
- Mover "Novo caso" para um botão primário no topo do quadro, abrindo um diálogo com a escolha da etapa inicial e o formulário. Hoje essa escolha está numa linha fixa.

**Arquivos:** `board-client.tsx`, `page.tsx` (se precisar de ajuste de dados), componente de diálogo novo ou reaproveitado.
**Migração:** não. O campo `color` já existe.
**Aceite:** etapa com e sem cor renderizam; botão "Novo caso" abre e cria um caso pela etapa escolhida; testes de integração existentes continuam passando.

## Fase 3 — Urgência no card

**Objetivo:** o card mostrar o que pede atenção, como a data vencida do Pipefy.

**Mudanças**
- Trocar a bolinha de alerta por uma etiqueta com texto (ex.: "Alerta vermelho"), usando o mesmo `FLAG_LABEL` do serviço.
- Mostrar "parado há N dias" no card, com base na última transição do caso (`WorkflowCaseTransition.createdAt`) ou, se não houver, na data de criação. Calcular no `getBoard`, em uma consulta agregada, sem N+1.

**Arquivos:** `lib/modules/workflow/service.ts` (`getBoard`), `board-client.tsx`.
**Migração:** não nesta etapa.
**Decisão necessária:** o card só informa o tempo parado (recomendado), ou também destaca em vermelho acima de um limite por etapa? O limite por etapa exige novo campo no banco e migração, e só seria feito com sua aprovação.
**Aceite:** teste de integração para o cálculo de dias (caso sem transição e caso com transição); cross-tenant preservado.

## Fase 4 — Estados vazios e orientação

**Objetivo:** primeiro uso mais claro, sem poluir a tela.

**Mudanças**
- Estado vazio por coluna com uma frase curta sobre o que a etapa representa e como um caso chega até ela.
- Quando o workflow não tem nenhum caso, um cartão de orientação com o próximo passo ("Crie o primeiro caso").
- Cartão de orientação pode ser dispensado. Guardar a dispensa em `localStorage` dentro de try/catch (preferência por visualizador, não é estado de negócio).

**Arquivos:** `board-client.tsx`.
**Migração:** não.
**Aceite:** estado vazio aparece sem casos; dispensa persiste no navegador; sem erro se `localStorage` estiver indisponível.

## Fase 5 — Visão em lista no celular

**Objetivo:** tornar o quadro legível em tela estreita.

**Mudanças**
- Alternador "Quadro | Lista" visível abaixo de `md`. No desktop, continua o quadro.
- Lista agrupada por etapa, com cada caso em uma linha: título, etiqueta de alerta, tempo parado, etapa.
- Usa os mesmos dados de `getBoard`. Nenhuma consulta nova.

**Arquivos:** `board-client.tsx` (ou componente de lista novo ao lado).
**Migração:** não.
**Decisão necessária:** a lista deve ser a visão padrão no celular, ou o usuário escolhe?
**Aceite:** captura em largura de 390 px sem rolagem horizontal; alternar preserva o caso selecionado; desktop inalterado.

## Fase 6 — Revisão e validação

- Capturas de tela de desktop e celular, claro e escuro, antes e depois, com Playwright (`deviceScaleFactor: 2` para as capturas finais).
- Verificar contraste de texto sobre as cores de etapa e de alerta. Cor de etapa não pode ser a única forma de identificar a etapa: o nome continua visível.
- `npx tsc --noEmit` e `npx vitest run` limpos.
- Revisão com você antes de commit.

## Ordem e dependências

1 → 2 → 3 → 4 → 5 → 6. Fases 1 e 2 são independentes de dados. Fase 3 depende de `getBoard`. Fase 5 depende de 3, porque reaproveita o tempo parado e a etiqueta.

## Decisões pendentes

1. Cor de marca (Fase 1).
2. Limite por etapa para destacar o card em vermelho (Fase 3). Se sim, há migração.
3. Lista como padrão no celular ou escolha do usuário (Fase 5).

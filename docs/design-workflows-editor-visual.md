# Design: Editor visual de regras dos workflows (fase c)

Status: **proposta — aguardando aprovação antes de implementar.**
Depende de: fase (a) (`docs/design-workflows.md`) e fase (b) (`docs/design-workflows-automacoes.md`), ambas em `main`.

## Problema

Hoje as automações são criadas e editadas em uma lista de formulário. Três problemas:

1. **Não dá para ver o fluxo.** Não se vê, numa mesma tela, de qual etapa sai cada regra e para onde o caso vai.
2. **A ordem não é controlável.** A avaliação usa `order` (um movimento por evento, na ordem da regra), mas a criação só
   grava `order = contagem atual`. Ao excluir uma regra, a ordem pode repetir. Não existe jeito de reordenar pela tela.
3. **Não dá para testar antes de ligar.** O gestor só descobre se a regra funciona quando um caso real dispara.

## Proposta

### 1. Mapa do workflow (somente leitura, com edição ao clicar)

- Colunas = etapas, na ordem do workflow.
- Cada automação aparece como cartão dentro da **etapa de origem**.
  - `MOVE_CASE`: seta até a etapa de destino.
  - `NOTIFY`: ícone de grupo com o nome do grupo.
  - `FLAG`: bolinha com a cor.
  - `CASE_IDLE`: selo "parado N dias".
- Cartão desligado aparece apagado. Clicar abre o formulário que já existe (reaproveitado, sem mudança de regra).

### 2. Ordem por arrastar

- Dentro de cada etapa de origem, o gestor arrasta os cartões para reordenar.
- Grava `order` com a mesma lógica de `reorderStages` (lista de ids, índice = ordem).
- O mapa mostra uma legenda: "a primeira regra que move o caso vence no mesmo envio".

### 3. Simular regra sobre um caso (sem gravar)

- Botão "Testar" em cada automação. O gestor escolhe um caso ativo do workflow.
- O sistema mostra, sem gravar nada:
  - se o gatilho dispararia com as respostas atuais do caso;
  - se a ação passaria pelas regras de fluxo (etapa seguinte, obrigatórios pendentes) ou seria `blocked`;
  - se outra regra mais antes na ordem ganharia.
- Usa as mesmas funções puras já existentes (`fieldMatches`, `planMove`, `missingRequiredTemplates`), para o resultado
  ser igual ao de uma execução real.

### Fora desta fase

- Composição de condições com E/OU num mesmo gatilho (ver pergunta 2).
- Regras entre workflows diferentes.
- Editor de texto ou linguagem própria para regras.

## Decisões propostas (padrões; podem ser trocados)

1. **Ordem por etapa de origem.** Só importa a ordem entre regras da mesma etapa, porque só elas avaliam no mesmo envio.
2. **Nenhuma migração.** Usa o campo `order` que já existe. Só mudam serviço, actions e interface.
3. **Permissão.** Reordenar e simular: `workflow:manage` (GESTOR, ADMIN e OWNER herdam). MEMBRO não vê o mapa de edição.
4. **Simulação não grava.** Nenhuma linha em `WorkflowCase`, `WorkflowCaseTransition`, `FormSubmission`,
   `WorkflowAutomationRun` ou `WorkflowNotification`. Isso é testado.
5. **Mapa respeita visibilidade.** O gestor vê todas as etapas; quem vê o workflow vê o mapa em modo leitura, sem
   detalhes de regras desligadas (só o gestor).

## Novas operações (previstas)

- `reorderAutomationsAction({ workflowId, stageId, orderedIds })`: valida que todos os ids são da etapa e do workflow da
  organização; regrava `order` em transação.
- `simulateAutomationAction({ automationId, caseId })`: devolve `{ fires, outcome, reason, winnerId? }` sem efeitos.

## Testes previstos

- Unitário: ordenação estável (ids duplicados ou ausentes são rejeitados); a regra de "primeira vence" dada uma lista ordenada.
- Integração:
  - reordenar com id de outra etapa ou de outra organização é recusado (`NOT_FOUND`);
  - MEMBRO não reordena nem simula (`FORBIDDEN`);
  - simular não altera nenhuma tabela (contagem de linhas antes e depois);
  - o resultado da simulação bate com a execução real para o mesmo caso e a mesma regra;
  - o mapa só lista automações da organização.
- Navegador (produção local): arrastar um cartão, recarregar e ver a nova ordem; simular e ver o resultado sem nova linha.

## Perguntas abertas

1. **Ordem por etapa (proposta) ou ordem global do workflow?** A proposta é por etapa, porque é a que faz diferença.
2. **E/OU nas condições: entra nesta fase ou fica para uma fase (d)?** Proposta: fica para depois. Hoje cada gatilho compara
   uma condição só, e E/OU muda o formato de `triggerConfig` e exige migração de dados.
3. **Simulação com caso real (proposta) ou com respostas digitadas na hora?** Caso real garante que o teste reflete dados
   de verdade. Respostas digitadas servem para regras sem caso ainda. Pode ser os dois, se você quiser.

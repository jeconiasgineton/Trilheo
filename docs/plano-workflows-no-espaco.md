# Plano: workflows no lugar das listas (opção 2)

Status: **aprovado nas decisões; implementação em etapas na branch de desenvolvimento.**
Nenhuma migração foi aplicada em produção. A `main` não recebe esta mudança sem aprovação.

## Pedido

- Dentro de cada espaço, a lista de listas vira uma lista de **workflows**. O botão "Adicionar lista" vira "Adicionar workflow".
- A página do workflow usa a barra da imagem aprovada: **Exportar CSV**, seletor **Kanban / Lista / Gantt / Calendário**, **Fases** e **Nova task**.
- Tarefas e casos passam a ter a mesma estrutura e os mesmos recursos.
- Dados podem ser perdidos (aceito).

## Decisões aceitas

1. **Pastas:** mantidas. Hierarquia: Workspace → Espaço → Pasta → **Workflow** → Tarefa.
2. **Projetos de Business Case:** cada projeto aprovado vira um workflow (hoje vira uma lista).
3. **Retrospectivas:** ligadas ao workflow (hoje ligadas à lista).
4. **Dados existentes:** casos atuais viram tarefas do workflow correspondente, preservando identificador, fase, formulários e histórico. Tarefas das listas são descartadas.
5. **Produção:** migração só roda em produção depois de testada localmente e de confirmação explícita.

## Modelo alvo

- `Workflow` (contêiner) ganha `folderId` (obrigatório após a migração), `order`, `viewConfig`. Mantém as regras atuais (`identifierFieldIds`, `identifierUnique`, `allowBackward`, `allowSkipStages`, `allowReopen`, `isActive`, `areaId`, `description`).
- `Workflow.pipelineId` = id do próprio workflow (pipeline de tipo `WORKFLOW`). Fases são `PipelinePhase`, como já está.
- `List` deixa de existir. `ProjectRetrospective` e `BusinessCase.generatedFromList` passam a apontar para `Workflow`.
- `Task` ganha `workflowId` (no lugar de `listId`), `identifier`, `flagColor`, `completedAt`, `createdById`. Mantém tudo que já é de tarefa: subtarefas, dependências, recorrência, marcos, prioridade, responsável, datas.
- `WorkflowCase` some. Cada caso vira uma `Task` com o mesmo id.
- `FormSubmission.caseId`, `WorkflowCaseTransition.caseId`, `WorkflowAutomationRun.caseId` e `WorkflowNotification.caseId` viram `taskId`.
- `WorkflowStageForm` (formulários por fase) continua valendo para qualquer tarefa do workflow.

## Etapas

- **E1. Modelo e migração (local):** alterar `prisma/schema.prisma`, escrever o SQL de migração (criar `Workflow.folderId`, mover casos para `Task`, repontar as tabelas filhas, remover `List` e `WorkflowCase`). Aplicar no banco local e conferir contagens antes e depois.
- **E2. Serviços:** `lib/modules/task`, `lib/modules/workflow`, `lib/modules/phase`, `lib/modules/workspace`, `business-case`, `export`, `api`, `search`, `knowledge`, `copilot`, `innovation` e `painel`. Typecheck verde.
- **E3. Telas:** página do espaço com a lista de workflows; página do workflow com a barra da imagem (Exportar CSV, Kanban/Lista/Gantt/Calendário, Fases, Nova task); detalhe da tarefa com formulários, histórico, automações e avisos.
- **E4. Testes:** atualizar os testes de integração que usam `listId` e `WorkflowCase`; suíte completa verde; testes de navegador nas telas do espaço e do workflow.
- **E5. Produção:** nova migração em produção só com confirmação explícita, depois de E1–E4 verdes na branch.

## Riscos

- Muitas telas e serviços dependem de `listId` e de `WorkflowCase`; a mudança precisa ser atômica na branch.
- Recorrência, dependências do Gantt e o histórico de casos precisam continuar funcionando depois da troca de entidade.
- A migração apaga dados. Antes de aplicar em produção, é preciso fazer backup do banco.

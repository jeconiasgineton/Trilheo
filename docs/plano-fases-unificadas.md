# Plano: fases unificadas (opção A)

Data: 2026-12-13. Status: **proposta, aguardando aprovação para executar**. Nenhuma alteração de dados foi feita.

## Decisão de produto (já tomada pela pessoa responsável)

Fases existem em tarefas (quadro de cada lista), ideias (pipeline de inovação) e workflows (casos). Todas devem:
- ser editáveis em qualquer lugar onde aparecem: criar colunas, alterar a ordem e excluir;
- continuar aceitando integração com formulários por fase;
- compartilhar um só modelo de dados e uma só implementação de tela.

## Modelo alvo

- `Pipeline` (id, organizationId, kind: `TASK` | `IDEA` | `WORKFLOW`, name). Uma lista tem um pipeline `TASK`; um board de inovação usa um pipeline `IDEA` (como hoje); um workflow tem um pipeline `WORKFLOW`.
- `PipelinePhase` (id, organizationId, pipelineId, name, order, color, `semantic`, isFinal). `semantic` substitui o `status` fixo de tarefas e o `stageType` de ideias: BACKLOG, ACTIVE, REVIEW, DONE, TRIAGE, ANALYSIS, APPROVED, REJECTED, CONVERTED, ou o valor livre `CUSTOM` para fases criadas pelo usuário em tarefas e workflows.
- Formulários por fase: a tabela atual `WorkflowStageForm` passa a ser `PhaseForm`, ligada a qualquer fase de qualquer tipo.
- Tarefa: `phaseId` (obrigatório após a migração). `status` continua gravado como espelho do `semantic` durante a transição, para API, exportação e webhooks não quebrarem.

## Regras decididas (podem ser ajustadas na aprovação)

1. **Excluir fase com itens:** exige escolher a fase de destino no mesmo pipeline; os itens são movidos. Não é possível excluir a última fase.
2. **Concluída:** exatamente uma fase `DONE` por pipeline de tarefas. Recorrência, evento `task.completed`, Gantt, API, busca e copiloto passam a usar `semantic = DONE` em vez da string `"done"`.
3. **Formulários:** ao excluir uma fase, os vínculos de formulário dela são removidos; submissões antigas permanecem com o histórico.
4. **Ordem:** reordenação por fase com a mesma regra de conjunto completo que já existe em `reorder.ts`.
5. **Business case:** a sequência de aprovação continua fixa; não entra neste plano.

## Etapas (cada uma com commit, testes e validação antes da próxima)

**F1. Modelo aditivo e backfill.** Criar `Pipeline` e `PipelinePhase`; colunas nulas `Task.phaseId`, `List.pipelineId`, `Workflow.pipelineId`. Migração copia `IdeaPipeline`/`IdeaPipelineStage` e `WorkflowStage` preservando os ids, e cria um pipeline `TASK` com as cinco fases padrão para cada lista, preenchendo `Task.phaseId` a partir do `status`. Nenhuma tela muda. Testes: contagens após backfill e mapeamento status → fase.

**F2. Serviço genérico de fases.** CRUD de fases, reordenação, exclusão com destino, proteção da última fase e da fase `DONE` única, vínculo de formulários. Testes: isolamento entre organizações, exclusão move os itens, reordenação exige conjunto completo.

**F3. Tarefas usam `phaseId`.** `createTask`, `updateTask`, `moveTask` e `moveTaskDates` resolvem a fase; `status` é derivado do `semantic`; recorrência, webhooks, Gantt, API, exportação e busca passam a usar `DONE`. Testes: recorrência e evento `task.completed` com fases personalizadas; API e exportação continuam com os mesmos valores de status.

**F4. Ideias usam `PipelinePhase`.** `Idea.pipelineStageId` aponta para `PipelinePhase` (ids preservados). Testes de movimentação, aprovação e pipeline público de captura.

**F5. Workflows usam `PipelinePhase`.** `WorkflowStage` vira fase; `WorkflowCase.currentStageId`, automações, notificações e submissões são reapontados. Testes: os 12 testes atuais de workflow continuam passando.

**F6. Tela única.** Um componente de quadro e um editor de fases usados nas listas de tarefas, nos boards de inovação e nos workflows: criar coluna, renomear, reordenar, excluir com destino, vincular formulário. Testes de navegador nos três ambientes.

**F7. Limpeza.** Remover `status` como fonte de verdade, `stageType` e as tabelas antigas. **Só depois de validar em produção e com aprovação explícita**, porque é irreversível.

## Riscos e controles

- **Dados de produção:** a migração F1 é aditiva e preserva ids; F3 e F4 trocam FKs. Antes de aplicar em produção: backup do Neon e script de verificação de contagens.
- **Build da Vercel** executa `prisma migrate deploy`: cada migração precisa ser reversível na prática (colunas novas nulas até o backfill terminar).
- **Tarefas recorrentes e webhooks** dependem da string `done` hoje; F3 só é concluída quando os testes de recorrência e de webhook passarem com fases personalizadas.
- **Merge na `main`:** F1 a F6 ficam no branch de trabalho. A integração na `main` precisa de aprovação, porque altera dados existentes.

## Estimativa

Sete etapas, cada uma com commit próprio. F1 e F2 são o núcleo e podem ser feitas sem risco para o uso atual. F3 é a etapa de maior risco.

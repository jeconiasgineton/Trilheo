# Design: Automações por gatilho nos workflows (fase b)

Status: **proposta — aguardando aprovação antes de implementar.**
Depende de: fase (a) (`docs/design-workflows.md`), já em produção.
Fase (c) (editor visual de regras) fica para depois desta.

## Problema

Hoje o caso só anda quando uma pessoa move. Não existe regra do tipo "se o formulário de inspeção
marcar *Recusado*, mande o caso para a etapa Retrabalho" nem aviso quando um caso fica parado.

## Gatilhos e ações predefinidos (o usuário só preenche os parâmetros)

**Gatilhos**

1. **Campo com valor** — dispara quando um envio de formulário do workflow tem o campo `X` igual (ou diferente) a um valor.
   Aplica-se a campos `YES_NO`, `SINGLE_CHOICE` e `NUMBER` (comparação `=`, `≠`, `>`, `<`).
2. **Caso entrou na etapa** — dispara quando o caso chega à etapa `S`.
3. **Caso parado** — dispara quando o caso está na etapa `S` há `N` dias sem movimentação.

**Ações**

1. **Mover caso** para a etapa `T`.
2. **Notificar** o grupo ou a área responsável pelo workflow (aviso dentro do app).
3. **Marcar alerta** no card do caso no quadro (cor/etiqueta, sem mover).

Cada automação tem: nome, `enabled`, um gatilho, uma ação e a ordem de execução.

## Decisões propostas (padrões; podem ser trocados)

1. **Automação não tem poder maior que o usuário.** Mover caso automaticamente segue as mesmas regras de
   fluxo do workflow. Para avançar, os formulários obrigatórios da etapa atual precisam estar preenchidos.
   Voltar ou reabrir **não** é permitido por automação.
2. **Sem laço.** Cada envio ou evento dispara no máximo uma movimentação automática por caso. Uma movimentação
   feita por automação não dispara novos gatilhos "entrou na etapa" na mesma rodada.
3. **Gatilhos de campo rodam na mesma transação do envio.** Se a ação de mover falhar pela regra de bloqueio,
   o envio do formulário continua salvo e a falha fica registrada na execução (não desfaz o envio).
4. **Gatilhos de tempo ("caso parado") exigem um agendador.** Isso só funciona com um job periódico
   (ex.: cron da Vercel, uma vez por dia). Ver pergunta 3.
5. **Não é retroativo.** Uma automação nova vale para eventos a partir da criação. Casos já existentes não são
   reprocessados, a menos que o gestor peça isso explicitamente.
6. **Rastreabilidade.** Toda ação automática gera `WorkflowCaseTransition` (quando move) com `actorId = null`
   e referência à automação, e um registro de execução com resultado (`ok`, `blocked`, `error`).
7. **Permissões.** Criar, editar e desligar automações: `workflow:manage` (GESTOR, ADMIN e OWNER herdam).
   Ver a execução no histórico do caso: quem vê o caso.

## Schema proposto (não aplicado)

```prisma
model WorkflowAutomation {
  id             String   @id @default(cuid())
  organizationId String
  workflowId     String
  name           String
  enabled        Boolean  @default(true)
  order          Int      @default(0)
  triggerType    String   // "FIELD_VALUE" | "STAGE_ENTERED" | "CASE_IDLE"
  triggerConfig  Json     // ex.: { stageId, templateId, fieldId, op, value } | { stageId, days }
  actionType     String   // "MOVE_CASE" | "NOTIFY" | "FLAG"
  actionConfig   Json     // ex.: { targetStageId } | { groupId } | { color }
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  runs WorkflowAutomationRun[]

  @@index([organizationId])
  @@index([workflowId])
}

model WorkflowAutomationRun {
  id             String   @id @default(cuid())
  organizationId String
  automationId   String
  caseId         String
  triggeredBy    String   // id do envio, ou "tempo"
  result         String   // "ok" | "blocked" | "error"
  detail         String?
  createdAt      DateTime @default(now())

  automation WorkflowAutomation @relation(fields: [automationId], references: [id], onDelete: Cascade)

  @@index([organizationId])
  @@index([automationId])
  @@index([caseId])
}
```

Os tipos e configurações ficam como `String` e `Json` validados na aplicação, como já é feito em `FormField.type`,
para poder acrescentar gatilhos sem migração.

## Execução

- `submitCaseForm` e `submitStageForm`: depois de gravar o envio, avalia as automações `FIELD_VALUE` e
  `STAGE_ENTERED` do workflow, na mesma transação.
- `moveCase`: avalia `STAGE_ENTERED` da etapa de destino (sem novo laço).
- Agendador: uma rota protegida (ex.: `/api/cron/workflows`) que avalia `CASE_IDLE`. Só é criada se a pergunta 3 for "sim".

## Testes previstos

- Unitário: avaliação de cada operador, de `triggerConfig` inválido e de laço (uma automação não dispara a si mesma).
- Integração: campo `Recusado = Sim` move o caso para Retrabalho; com obrigatório pendente na etapa atual, a
  movimentação é `blocked` e o envio continua salvo; automação desligada não executa; isolamento entre organizações;
  MEMBRO não cria automação; automação criada não altera casos antigos.

## Perguntas abertas

1. **Movimento automático pode pular etapas?** Proposta: não. Só move para a etapa seguinte, a não ser que
   `allowSkipStages` esteja ligado no workflow.
2. **Notificação:** só aviso dentro do app, ou também e-mail (já temos o Resend)? Proposta: só dentro do app nesta fase.
3. **"Caso parado" precisa entrar nesta fase?** Exige um cron diário. Proposta: incluir, usando o agendador da
   Vercel, se o plano permitir. Se não permitir, fica fora desta fase.
4. **Automação de campo deve aceitar comparação numérica (`>`, `<`)?** Proposta: sim, só para campos `NUMBER`.

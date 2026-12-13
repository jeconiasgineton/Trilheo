# Design: Workflows com etapas, formulários por etapa e casos

Status: **proposta — aguardando aprovação antes de aplicar a migration.**
Fase: (a) de três. Fase (b) = motor de automações por gatilho. Fase (c) = editor visual de regras.

## Problema

Hoje um formulário é um registro isolado (`FormSubmission`). Não existe:

- uma entidade que percorra várias etapas (ex.: um veículo que passa pela portaria, depois pela doca e depois pela saída);
- vínculo entre formulários de etapas diferentes;
- bloqueio: avançar de etapa só depois que os formulários obrigatórios da etapa atual forem preenchidos.

O pipeline configurável que já existe (`IdeaPipelineStage`) é só para ideias e não aceita formulários.

## Decisões (padrões adotados nesta proposta; podem ser trocados)

1. **Workflow é uma entidade nova**, separada de `IdeaPipeline` e de `List`. Não reaproveitamos tarefas, para não misturar o fluxo de coleta com o fluxo de projetos.
2. **Caso (`WorkflowCase`)** é o item que percorre o fluxo. Ele é criado quando o formulário da primeira etapa é enviado. O identificador é uma **chave composta** formada por um ou mais campos da primeira etapa (ex.: placa + data). A chave é normalizada (texto sem espaços extras, maiúsculas) e gravada em `identifier`.
   - `identifierUnique` (padrão `false`): quando ligado, não pode haver dois casos **abertos** com a mesma chave no workflow. Casos concluídos não bloqueiam uma nova abertura com a mesma chave.
3. **Formulário por etapa** (`WorkflowStageForm`) tem `required` (obrigatório ou não) e ordem.
4. **Bloqueio:** o caso só sai da etapa S para a próxima quando todos os formulários obrigatórios de S tiverem um envio com `caseId` do caso e `stageId` = S.
5. **Regras de movimentação são configuráveis por workflow**, com padrão restritivo:
   - `allowBackward` (padrão `false`): permite o caso voltar para uma etapa anterior.
   - `allowSkipStages` (padrão `false`): permite pular etapas. Quando ligado, as etapas puladas não exigem formulários obrigatórios, e a transição fica marcada como `skipped`.
   - `allowReopen` (padrão `false`): permite reabrir um caso concluído.
   Cada flag só tem efeito se o gestor a ligar nas configurações do workflow. Mudar uma flag vale a partir da próxima movimentação; transições já registradas não mudam.
6. **Permissões:**
   - `workflow:manage` (criar e configurar workflow, etapas e flags) = GESTOR. ADMIN e OWNER herdam pela hierarquia.
   - `case:advance` (avançar caso, respeitando o bloqueio) = MEMBRO, desde que ele tenha acesso aos formulários da etapa.
   - `case:revert` (voltar caso, com `allowBackward`) e `case:reopen` (reabrir caso concluído, com `allowReopen`) = GESTOR. ADMIN e OWNER herdam pela hierarquia.
7. **Offline:** a fila offline passa a carregar `caseId` e `stageId`. O servidor revalida a etapa no envio; se a etapa já mudou, a submissão é recusada e continua na fila (limitação já conhecida hoje).
8. **Visibilidade de workflow:** nesta fase, o workflow segue a área do workflow (`areaId`), com a mesma regra de grupos dos formulários. Acesso fino por grupo no workflow fica para depois.

## Schema proposto (não aplicado)

```prisma
model Workflow {
  id               String   @id @default(cuid())
  organizationId   String
  name             String
  description      String?
  areaId           String?
  identifierFieldIds Json?  // ids (ordenados) dos FormFields da primeira etapa que compõem a chave do caso
  identifierUnique Boolean  @default(false) // não permite dois casos abertos com a mesma chave
  isActive         Boolean  @default(true)
  allowBackward    Boolean  @default(false) // caso pode voltar para etapa anterior
  allowSkipStages  Boolean  @default(false) // caso pode pular etapas
  allowReopen      Boolean  @default(false) // caso concluído pode ser reaberto
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt

  organization Organization       @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  area         Area?              @relation(fields: [areaId], references: [id], onDelete: Restrict)
  stages       WorkflowStage[]
  cases        WorkflowCase[]

  @@index([organizationId])
}

model WorkflowStage {
  id             String   @id @default(cuid())
  organizationId String
  workflowId     String
  name           String
  order          Int      @default(0)
  color          String?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  organization Organization        @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  workflow     Workflow            @relation(fields: [workflowId], references: [id], onDelete: Cascade)
  forms        WorkflowStageForm[]
  cases        WorkflowCase[]      @relation("CurrentStage")

  @@index([organizationId])
  @@index([workflowId, order])
}

model WorkflowStageForm {
  id             String   @id @default(cuid())
  organizationId String
  stageId        String
  templateId     String
  order          Int      @default(0)
  required       Boolean  @default(true)
  createdAt      DateTime @default(now())

  organization Organization  @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  stage        WorkflowStage @relation(fields: [stageId], references: [id], onDelete: Cascade)
  template     FormTemplate  @relation(fields: [templateId], references: [id], onDelete: Cascade)

  @@unique([stageId, templateId])
  @@index([organizationId])
}

model WorkflowCase {
  id              String    @id @default(cuid())
  organizationId  String
  workflowId      String
  currentStageId  String
  identifier      String?   // chave composta normalizada (ex.: "ABC1D23|2026-12-13")
  createdById     String?
  completedAt     DateTime?
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt

  organization Organization       @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  workflow     Workflow           @relation(fields: [workflowId], references: [id], onDelete: Cascade)
  currentStage WorkflowStage      @relation("CurrentStage", fields: [currentStageId], references: [id], onDelete: Restrict)
  createdBy    User?              @relation(fields: [createdById], references: [id], onDelete: SetNull)
  submissions  FormSubmission[]
  transitions  WorkflowCaseTransition[]

  @@index([organizationId])
  @@index([workflowId, identifier])
}

model WorkflowCaseTransition {
  id             String   @id @default(cuid())
  organizationId String
  caseId         String
  fromStageId    String?
  toStageId      String
  skipped        Boolean  @default(false) // true quando a movimentação pulou etapas (allowSkipStages)
  reopened       Boolean  @default(false) // true quando reabriu um caso concluído (allowReopen)
  actorId        String?
  createdAt      DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  case         WorkflowCase @relation(fields: [caseId], references: [id], onDelete: Cascade)

  @@index([organizationId])
  @@index([caseId])
}

// Alterações em FormSubmission (colunas nulas, sem quebrar dados existentes):
//   caseId  String?  -> WorkflowCase, onDelete SetNull
//   stageId String?  -> WorkflowStage, onDelete SetNull
//   @@index([caseId])
```

Os nomes das relações (`"CurrentStage"`) e o `onDelete` seguem o padrão já usado no schema. Não rodei `prisma format`, para não gerar ruído de diff.

## Migration

Uma única migration aditiva (`workflows`): cria as quatro tabelas novas e adiciona duas colunas nulas em `FormSubmission`. Não altera nem remove dados existentes. Rollback: remover as tabelas e as colunas.

## Regras de negócio no service (`lib/modules/workflow/service.ts`)

- `createCase`: valida que o template é da etapa inicial; monta a chave composta a partir de `identifierFieldIds`; se `identifierUnique` estiver ligado, recusa quando já existe caso aberto com a mesma chave (verificado na mesma transação da criação); cria o caso e grava o envio com `caseId` e `stageId`.
- Unicidade: a checagem fica no service, dentro de uma transação com lock por workflow+chave (`pg_advisory_xact_lock`). Um índice único parcial (`WHERE completedAt IS NULL`) não serve aqui, porque ele se aplicaria a todos os workflows, e nem todos ligam `identifierUnique`. Se for preciso garantia no banco, o caminho é uma coluna `openKey` preenchida só enquanto o caso está aberto e com `identifierUnique` ligado.
- `submitStageForm`: exige que o caso esteja na etapa informada e que o formulário pertença a essa etapa.
- `moveCase(caseId, targetStageId)`: é a única função que muda `currentStageId`. Ela aplica as flags do workflow:
  - **Avanço para a etapa seguinte**: exige que os formulários obrigatórios da etapa atual tenham envio para o caso. Registra `WorkflowCaseTransition`.
  - **Pular etapas** (só com `allowSkipStages`): aceita um destino à frente de mais de uma etapa. As etapas intermediárias não exigem formulários, e a transição fica com `skipped = true`. Sem a flag, qualquer salto recusa com erro.
  - **Voltar** (só com `allowBackward`): aceita destino anterior. Sem a flag, recusa.
  - **Concluir**: ao chegar na última etapa, marca `completedAt`.
  - **Reabrir** (só com `allowReopen`): um caso concluído volta à etapa informada e `completedAt` é limpo. Sem a flag, recusa.
- **Envios anteriores ao retorno**: quando um caso volta para a etapa S, só contam para o bloqueio os envios de S feitos depois da última entrada do caso em S. Os envios antigos continuam no histórico. Isso evita que um formulário preenchido antes do retorno libere a etapa sem nova conferência.
- Todas as funções filtram por `organizationId`.

## Testes previstos

- Unitário: a regra de bloqueio, com formulários obrigatórios, opcionais e sem envio.
- Integração: não avança sem o obrigatório; avança com o obrigatório; opcional não bloqueia; envio para etapa errada é recusado; isolamento entre organizações; permissão de MEMBRO e GESTOR; envio offline com etapa já mudada é recusado.

## Interface (fase a)

- `/[orgSlug]/workflows`: lista e criação de workflow (GESTOR+).
- Tela do workflow: etapas em colunas, formulários por etapa (obrigatório ou não), casos em cada coluna com botão "Avançar" quando o bloqueio estiver liberado.
- Tela do caso: histórico de envios por etapa e transições.

## Testes adicionais das flags

- Com `allowBackward` desligado, voltar é recusado; ligado, volta e exige de novo os obrigatórios da etapa de destino (só envios posteriores à última entrada).
- Com `allowSkipStages` desligado, pular é recusado; ligado, a etapa pulada não bloqueia e a transição sai com `skipped = true`.
- Com `allowReopen` desligado, reabrir é recusado; ligado, limpa `completedAt` e registra a transição.
- Mudar uma flag no meio de um caso não altera transições já gravadas.
- Chave composta: dois envios com a mesma placa e datas diferentes geram chaves diferentes; com `identifierUnique` ligado, a segunda abertura com a mesma placa e data é recusada enquanto a primeira estiver aberta, e aceita depois que ela for concluída.
- Permissão: MEMBRO não consegue voltar nem reabrir caso (recusado no service, não só na tela); GESTOR e ADMIN conseguem.

## Perguntas abertas

1. Formulário pode aparecer em mais de uma etapa do mesmo workflow? (proposta: sim, mas cada etapa conta os envios com `stageId` próprio)
2. A unicidade com `identifierUnique` é garantida só pelo service (com lock) ou também por coluna `openKey` com índice único no banco? (proposta: só service com lock nesta fase; `openKey` se aparecer corrida em produção)

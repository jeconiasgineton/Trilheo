# Plano por fase: melhorias de gestão de projetos

Status: **proposta, aguardando aprovação**. Nenhuma linha de código foi alterada.

Origem: recomendações de `docs/analise-mercado-gestao-projetos.md`. A regra que guia todas as fases: **toda funcionalidade genérica se liga a um objeto de inovação** (ideia, business case, benefício ou projeto).

## Como ler o plano

- **Migração:** indica se a fase altera o banco. Toda migração será apresentada antes de ir para produção, como combinado.
- **Dependências:** a ordem segue o valor e o risco. As fases 1 a 3 não mexem no banco e podem começar já.
- **Aceite:** o que precisa estar verdadeiro para a fase ser considerada pronta. Toda fase passa por `tsc`, pela suíte completa e por captura de tela em desktop e celular, quando há interface.
- **Isolamento:** toda consulta nova filtra por `organizationId`, com teste de isolamento entre organizações.

---

## Fase 1: exportação CSV

> **Status:** implementada no working tree (ainda não commitada). Testes: 259 passando, incluindo isolamento entre organizações e permissão. Verificada no navegador: download pela lista de tarefas, status de erro (400, 404) e links presentes nas telas de board e de inovação.

**Objetivo:** o comprador leva os dados para fora da ferramenta sem depender do suporte.

**Escopo**
- Exportar tarefas de uma lista, ideias de um board, business cases e benefícios.
- Respeitar as permissões de quem exporta: só sai o que a pessoa já consegue ver.
- Separador configurável (vírgula ou ponto e vírgula, para planilhas em pt-BR), com BOM UTF-8 para acentos no Excel.

**Arquivos prováveis:** `lib/modules/export/` (novo, com `csv.ts` puro), uma rota de download por tipo, botão "Exportar CSV" nas telas de lista e board.

**Migração:** não.
**Testes:** unitários do escaper de CSV (aspas, quebras de linha, separador, BOM); integração de exportação com isolamento cross-tenant e permissão.
**Aceite:** arquivo abre no Excel com acentos corretos; MEMBRO não exporta business cases que não vê.
**Risco:** baixo.

## Fase 2: painel de inovação fixo

**Objetivo:** mostrar o valor do programa de inovação sem a parte aberta de personalização.

**Escopo**
- Saúde do pipeline: quantas ideias em cada etapa e tempo médio parado.
- Business cases: quantos em aprovação, aprovados e reprovados, e ROI médio dos aprovados.
- Benefícios: previsto x realizado, por período.
- Filtro simples por board e por período.

**Arquivos prováveis:** `lib/modules/innovation/` (agregações), rota `app/(dashboard)/[orgSlug]/innovation/painel`.
**Migração:** não. Tudo sai de agregações sobre tabelas existentes.
**Decisão já tomada:** nenhum widget personalizável nesta fase. A personalização só será considerada depois que o painel fixo for usado de verdade.
**Testes:** integração das agregações com dados conhecidos; isolamento cross-tenant.
**Aceite:** números do painel batem com a contagem feita direto nas telas de origem.
**Risco:** baixo. Atenção a consultas lentas com muitas ideias; limitar por período desde o início.

## Fase 3: calendário

**Objetivo:** ver prazos das tarefas por dia, semana e mês.

**Escopo**
- Nova visão de `Task` derivada de `startDate` e `dueDate`, sem copiar dados.
- Mostra marcos (`isMilestone`) como marcador de um dia.
- Tarefas sem data aparecem numa faixa lateral, igual ao Gantt.
- Clicar numa tarefa abre o mesmo diálogo de edição.

**Arquivos prováveis:** `app/(dashboard)/[orgSlug]/workspace/[spaceId]/list/[listId]/calendar-chart.tsx`, mais a aba no `task-board-client.tsx`.
**Migração:** não.
**Decisão já tomada:** visão mensal por padrão no desktop e semanal no celular, reaproveitando a lógica de troca Quadro/Lista já usada no workflow.
**Testes:** unitário da expansão de tarefas que cruzam mais de um dia.
**Aceite:** tarefa que vai de 28/12 a 03/01 aparece nos cinco dias; sem data, não aparece no calendário.
**Risco:** baixo.

## Fase 4: log de atividade nos objetos de inovação

**Objetivo:** saber quem fez o quê em ideia, business case, aprovação e benefício.

**Escopo**
- Registrar criação, edição, mudança de etapa, aprovação, reprovação e registro de benefício.
- Linha do tempo na página do objeto.
- Só objetos de inovação nesta fase. Sem log genérico do sistema.

**Modelo novo:** `ActivityEvent` com `organizationId`, `entityType`, `entityId`, `actorId`, `action`, `payload` (JSON) e `createdAt`. Índice por `organizationId` e `entityType`+`entityId`.

**Migração:** **sim**. Tabela nova e aditiva. Será apresentada para aprovação antes de produção.
**Arquivos prováveis:** `lib/modules/activity/` (novo), chamadas de registro dentro dos services de `innovation` e `business-case`, componente de linha do tempo.
**Testes:** integração garantindo que cada ação relevante gera exatamente um evento; isolamento cross-tenant; evento não é gerado quando a ação falha.
**Aceite:** aprovação de business case aparece na linha do tempo com o nome de quem aprovou.
**Risco:** médio. Registrar dentro da mesma transação da ação, para não haver evento sem mudança.

## Fase 5: notificações gerais e @menções

**Objetivo:** a pessoa é avisada quando é citada ou quando algo relevante acontece na tarefa dela.

**Escopo**
- Menção com `@nome` em comentários de tarefa, ideia e business case.
- Notificação de atribuição (alguém te colocou como responsável) e de comentário em tarefa sua.
- Central de avisos simples, com contagem de não lidos. Reaproveita o padrão de leitura por pessoa já usado no workflow.

**Modelo novo:** `Notification` geral, separado de `WorkflowNotification` (que tem `workflowId` obrigatório). Não vou forçar o modelo de workflow a servir a tudo.

**Migração:** **sim**. Tabela nova, aditiva.
**Arquivos prováveis:** `lib/modules/notification/` (novo), ajuste em `lib/modules/comment/` para extrair menções, componente de central de avisos no cabeçalho.
**Testes:** extração de menções (puro); notificação não é enviada a quem não tem acesso ao objeto; isolamento.
**Aceite:** menção a alguém sem acesso à tarefa não gera aviso nem revela o conteúdo.
**Risco:** médio. Cuidado com avisos excessivos: menção gera aviso; comentário sem menção só avisa o responsável.

## Fase 6: encerramento de projeto com lições aprendidas

**Objetivo:** fechar o fluxo central do produto ("conhecimento → replicação"), que hoje termina em zero.

**Escopo**
- Ao concluir um projeto (lista gerada de business case), uma etapa de encerramento: resultado obtido, o que funcionou, o que não funcionou, o que replicar.
- Vinculado ao business case de origem e ao benefício registrado.
- Página de conhecimento: lista pesquisável de encerramentos, filtrada por board e por tipo de problema.

**Modelo novo:** `ProjectRetrospective` com `organizationId`, `listId` (projeto), `businessCaseId`, `outcome`, `whatWorked`, `whatDidnt`, `replicate` (texto) e `closedById`/`closedAt`.

**Migração:** **sim**. Tabela nova, aditiva.
**Arquivos prováveis:** `lib/modules/knowledge/` (novo), página `app/(dashboard)/[orgSlug]/knowledge/`, ação de encerramento na tela do projeto.
**Decisão já tomada:** replicação entre organizações fica fora. Esta fase entrega só o registro e a busca dentro da organização.
**Testes:** encerramento só para projeto concluído; um projeto não pode ter dois encerramentos; isolamento.
**Aceite:** encerramento aparece na página de conhecimento e no business case de origem.
**Risco:** médio. Definir bem o que é "projeto concluído" antes de implementar.

## Fase 7: tarefas recorrentes

**Objetivo:** rotinas de melhoria contínua, como a revisão mensal de benefício, sem recriar tarefa na mão.

**Escopo**
- Regra simples: diária, semanal ou mensal, com dia da semana ou dia do mês.
- Ao concluir uma ocorrência, cria a próxima com a mesma atribuição.
- Pausar e encerrar a recorrência.

**Migração:** **sim**. Campo de regra na `Task` (JSON nulo) e, se necessário, campo de ocorrência anterior.
**Arquivos prováveis:** `lib/modules/task/recurrence.ts` (puro, calcula a próxima data), ajuste em `updateTask` para gerar a próxima ocorrência.
**Testes:** cálculo de próxima data (fim de mês, ano bissexto, mudança de horário de verão); não gerar duplicata se a tarefa for concluída duas vezes.
**Aceite:** tarefa mensal concluída em 31/01 gera a próxima em 28/02 (ou último dia do mês).
**Risco:** médio. Regras de calendário são fáceis de errar; os testes precisam cobrir os casos de borda.

## Fase 8: busca global

**Objetivo:** achar ideia, tarefa, business case ou encerramento sem navegar por telas.

**Escopo**
- Campo de busca no cabeçalho, agrupando resultados por tipo.
- Respeita as permissões de cada tipo.
- Busca por texto simples nesta fase; sem busca semântica.

**Migração:** não obrigatória. Se a busca ficar lenta, índices de texto no PostgreSQL entram como migração própria, com aprovação.
**Arquivos prováveis:** `lib/modules/search/` (novo), componente de busca no layout.
**Testes:** resultado de um tipo não aparece para quem não tem permissão nele; isolamento cross-tenant.
**Aceite:** busca por parte do título acha o item em todos os tipos.
**Risco:** baixo a médio, dependendo do volume de dados.

## Fase 9: Gantt arrastável

**Objetivo:** mudar prazos diretamente na barra.

**Escopo**
- Arrastar para mover e alças nas bordas para alterar início ou fim.
- Ao mover uma tarefa com sucessoras, perguntar antes de mover as sucessoras junto. Nunca mover em silêncio.
- Recalcular o caminho crítico ao soltar.

**Migração:** não.
**Arquivos prováveis:** `gantt-chart.tsx` (eventos de ponteiro), `updateTask` já existente para gravar as datas.
**Decisão já tomada:** sem biblioteca nova de Gantt. A lógica atual de posição já está pronta; falta só o arrasto.
**Testes:** cálculo de nova data a partir do deslocamento em pixels (puro); cadeia de sucessoras recalculada corretamente.
**Aceite:** arrastar uma barra de 5 dias em 3 dias para a frente muda início e fim em 3 dias; sucessoras só mudam se a pessoa confirmar.
**Risco:** médio. Interação com o celular precisa ser testada; no celular, manter só a edição pelo diálogo.

## Fase 10: SSO e 2FA

> **Status:** adiada. Não iniciada; depende das credenciais OAuth do Google e da Microsoft e de decisão sobre o plano de recuperação de conta.

**Objetivo:** atender a clientes que exigem login corporativo e segundo fator.

**Escopo**
- Login com Google e Microsoft, com vínculo à conta existente pelo e-mail verificado.
- 2FA por aplicativo autenticador, opcional por usuário e obrigatório por organização se o dono ativar.

**Migração:** **sim**, para vínculo de conta externa e segredo do 2FA. Será apresentada antes de produção.
**Dependências externas:** credenciais de OAuth do Google e da Microsoft. Pedirei as chaves quando a fase começar.
**Testes:** vínculo não cria conta duplicada; 2FA inválido bloqueia; código de recuperação funciona uma vez.
**Aceite:** usuário com 2FA ativo não entra sem o código; SSO de domínio não vinculado é recusado.
**Risco:** alto. Erro aqui pode trancar clientes para fora. Exigirá plano de recuperação de conta antes de ir para produção.

## Fase 11: API pública e webhooks

**Objetivo:** integrar o Trilheo com outras ferramentas, reaproveitando o motor de automação.

**Escopo**
- Chaves de API por organização, com escopo de leitura ou escrita.
- Webhooks de eventos: tarefa criada ou concluída, idea movida de etapa, business case aprovado, benefício registrado.
- Assinatura HMAC em cada envio; reentrega manual.

**Modelo novo:** `ApiKey` (hash da chave, nunca a chave em texto) e `WebhookEndpoint` com `events` e `secret`.
**Migração:** **sim**.
**Testes:** chave revogada não funciona; webhook com assinatura inválida é recusado; evento não vaza para outra organização.
**Aceite:** evento de aprovação de business case chega ao endpoint configurado com assinatura verificável.
**Risco:** alto. Superfície de ataque nova. Rate limit e log de entregas obrigatórios antes de liberar.

## Fase 12: Copiloto nos demais objetos

**Objetivo:** levar a IA contextual ao projeto, ao business case e ao benefício, como o roteiro de IA já prevê.

**Escopo**
- Copiloto nas telas de projeto (lista), business case e benefício.
- Cada contexto usa só os dados do objeto aberto, como já é feito em ideia e tarefa.

**Migração:** não.
**Arquivos prováveis:** `lib/modules/copilot/` (novos contextos), botões nas telas de projeto, business case e benefício.
**Testes:** o contexto enviado contém só dados do objeto da organização da pessoa; isolamento.
**Aceite:** pergunta sobre um business case responde com os números dele, não com texto genérico.
**Risco:** médio. Custo de API e vazamento de contexto; limitar tamanho e registrar uso.

---

## Ordem e dependências

1 → 2 → 3 (sem migração, começam já)
4 → 5 (a central de avisos e a linha do tempo se completam)
6 depende de 4 (o encerramento aparece na linha do tempo)
7 e 8 independentes
9 depende de 3 (o calendário e o Gantt compartilham a lógica de datas)
10, 11 e 12 por último, por risco e dependência de chaves externas

## Migrações previstas

| Fase | Mudança | Aprovação |
|---|---|---|
| 4 | tabela `ActivityEvent` | antes de produção |
| 5 | tabela `Notification` | antes de produção |
| 6 | tabela `ProjectRetrospective` | antes de produção |
| 7 | campo de regra de recorrência em `Task` | antes de produção |
| 10 | vínculo de conta externa e segredo de 2FA | antes de produção |
| 11 | `ApiKey` e `WebhookEndpoint` | antes de produção |

Todas são aditivas. Nenhuma altera coluna existente.

## Decisões pendentes para você

Nenhuma. Já escolhi o padrão em cada fase onde havia alternativa. Você pode redirecionar qualquer uma delas.

# Análise de aderência ao mercado de gestão de projetos

Status: **análise para decisão**. Nenhum código foi alterado.

## Método

- **Referência:** lista de 40 funções. As 29 de gestão de projetos aparecem de forma recorrente nas plataformas de mercado (ClickUp, Asana, monday.com, Smartsheet, Wrike, Jira). As 11 de inovação vêm do núcleo do produto (`00-contexto-geral-innovation-workspace.md`).
- **Pontuação:** 1 = implementado e funcional; 0,5 = parcial; 0 = ausente. Cada item foi conferido no código, não no status declarado em documentos antigos.
- **Limite:** a lista de referência é uma construção a partir das fontes pesquisadas, que são em sua maioria textos de fornecedores. Não testei cada concorrente funcionalidade a funcionalidade; por isso o percentual mede aderência a essa lista, não a um ranking de produtos.

## Resultado

| Recorte | Itens | Pontuação | Aderência |
|---|---|---|---|
| Gestão de projetos (geral) | 29 | 12,0 | **41%** |
| Núcleo de inovação | 11 | 9,0 | **82%** |
| Total | 40 | 21,0 | **52%** |

O núcleo de inovação está bem coberto. A lacuna está na camada geral de gestão de projetos, que é justamente o que os concorrentes mais vendem.

## Matriz por função

| Grupo | Função | Nota | Evidência |
|---|---|---|---|
| PM | Lista de tarefas | 1 | visão lista |
| PM | Kanban | 1 | visão kanban |
| PM | Gantt com dependências e marcos | 1 | `gantt-chart.tsx` |
| PM | Gantt arrastável | 0 | não existe |
| PM | Calendário | 0 | não existe |
| PM | Carga de trabalho | 1 | workload |
| PM | Subtarefas | 1 | `parentTaskId` |
| PM | Tarefas recorrentes | 0 | não existe |
| PM | Controle de tempo | 0 | não existe |
| PM | Sprints / Agile | 0 | não existe |
| PM | Automações | 1 | motor de workflow |
| PM | Dashboards e relatórios | 0,5 | painéis fixos, sem personalização |
| PM | Campos customizados em tarefas | 0 | só existem nos formulários |
| PM | Exportação CSV/Excel | 0 | não existe |
| PM | Metas e resultado | 0,5 | benefício previsto x realizado, sem OKR |
| PM | Comentários | 1 | módulo comment |
| PM | Anexos | 1 | módulo attachment |
| PM | @menções | 0 | não existe |
| PM | Notificações | 0,5 | só para workflows |
| PM | Log de atividade / auditoria | 0 | adiado |
| PM | Busca global | 0 | não existe |
| PM | Base de conhecimento | 0 | não existe |
| PM | Quadro branco | 0 | não existe |
| PM | Modelos reutilizáveis | 0,5 | modelos de formulário e de workflow |
| PM | Permissões por papel e grupo | 1 | access + permissions |
| PM | API pública / webhooks | 0 | webhook só para Stripe |
| PM | App móvel / offline | 0,5 | PWA e coleta offline; sem app publicado |
| PM | SSO / 2FA | 0 | só e-mail e senha |
| PM | IA contextual | 0,5 | Copiloto só em ideia e tarefa |
| INOV | Captura por formulário e QR | 1 | formulário público |
| INOV | Pipeline configurável | 1 | pipelines de inovação |
| INOV | Matriz GUT | 1 | módulo innovation |
| INOV | Score configurável | 0,5 | só GUT |
| INOV | Ferramentas de melhoria | 0,5 | 3 de 8 |
| INOV | Business case com ROI e payback | 1 | módulo business-case |
| INOV | Aprovação multinível | 1 | Gestor → Admin |
| INOV | Benefício previsto x realizado | 1 | registro de benefício |
| INOV | Projeto gerado da aprovação | 1 | criação automática de lista |
| INOV | Conhecimento e replicação | 0 | não existe |
| INOV | Workflow com etapas e formulários | 1 | módulo workflow |

## Diagnóstico

**Forças que não devemos perder:** a cadeia de inovação, do pipeline à aprovação e ao benefício, é o que os concorrentes de gestão de projetos não oferecem de forma nativa. Ela é o diferencial e deve guiar as decisões.

**Lacunas mais caras:**
1. **Calendário e exportação:** são pedidos básicos de qualquer comprador. A ausência de exportação trava a análise fora da ferramenta.
2. **Conhecimento:** é a última etapa do fluxo central do produto ("conhecimento → replicação") e está em zero. É uma lacuna de core, não de paridade.
3. **Governança:** sem log de atividade e sem SSO/2FA, o produto perde força em clientes maiores, que é onde o business case mais vale.
4. **Colaboração:** menções, busca e notificações gerais fazem o dia a dia parecer incompleto.

## Recomendações (sem perder o núcleo)

Regra de decisão: **toda funcionalidade genérica deve se ligar a um objeto de inovação** (ideia, business case, benefício ou projeto). Assim, o produto cresce em paridade sem virar um clone do ClickUp.

### Prioridade 1: alto impacto, baixo risco, dentro do núcleo

1. **Exportação CSV** de tarefas, ideias, business cases e benefícios. Esforço baixo, valor imediato para o comprador.
2. **Painel de inovação fixo:** saúde do pipeline, ROI médio, benefício previsto x realizado. Entrega o "dashboard" sem a parte aberta de personalização, que ainda não foi decidida.
3. **Encerramento de projeto com lições aprendidas,** vinculado ao business case. É o primeiro passo do fluxo "conhecimento → replicação", com a estrutura mínima: um registro por projeto concluído, pesquisável por tipo de problema.
4. **Log de atividade nos objetos de inovação** (ideia, business case, aprovação, benefício). Limitado a esses objetos, para não abrir um log genérico de todo o sistema.

### Prioridade 2: paridade de mercado, esforço médio

5. **Calendário** como visão de `Task`, derivada de início e fim, sem copiar dados (regra já fixada no projeto).
6. **@menções e notificações de tarefa,** reaproveitando a infraestrutura de avisos de workflow.
7. **Tarefas recorrentes,** úteis para rotinas de melhoria contínua, como a revisão mensal de benefício.
8. **Busca global** sobre ideias, tarefas e casos.
9. **Gantt arrastável,** só depois de tratar com cuidado as dependências e o caminho crítico, porque mover uma barra altera as datas das sucessoras.

### Prioridade 3: enterprise e integrações

10. **SSO (Google e Microsoft) e 2FA,** antes de vender a clientes maiores.
11. **API pública e webhooks,** reaproveitando o motor de automação.
12. **Copiloto nos demais objetos** (projeto, business case, benefício), como já previsto no roteiro de IA.

### Não recomendado agora

- **Sprints/Agile:** foge do foco de inovação e exige uma semântica própria de iteração.
- **Controle de tempo:** pode desviar o produto para folha de horas. Só vale se um cliente exigir.
- **Campos customizados em tarefas:** os formulários já cobrem a necessidade de campos próprios. Adicionar outro mecanismo duplica conceito.
- **Quadro branco e base de conhecimento estilo wiki:** estão no escopo do produto, mas não são prioridade frente à lacuna de conhecimento ligada aos projetos.

## Próximo passo sugerido

Montar o plano por fase das prioridades 1 e 2, no mesmo formato dos planos de visual, e validar com você a ordem antes de implementar.

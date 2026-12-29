# Plano: convites, confirmação de e-mail, workspaces por pessoa e organizações

Pedido (resumo): qualquer pessoa convida outras por e-mail. Quem é convidado
faz o próprio cadastro e cria a própria senha, recebe um e-mail para confirmar
o endereço e entra como **convidado**. Só ADMIN e OWNER alteram o perfil de
alguém. Um usuário novo não vê nenhum workspace até ser adicionado a um. Uma
pessoa pode pertencer a mais de uma organização, e o sistema precisa de uma
tela para gerenciar organizações.

## Decisões

1. **Convite**: qualquer membro (inclusive convidado) cria um convite com e-mail.
   O papel do convite é sempre CONVIDADO. O convite expira em 7 dias e pode ser
   revogado por quem convidou ou por ADMIN/OWNER.
2. **Aceite**: o link `/convite/<token>` leva a uma tela de cadastro (nome e
   senha escolhidos pela pessoa). Se já existe conta com o e-mail convidado, a
   pessoa entra com a conta dela e aceita o convite (vira membro da organização).
3. **Confirmação de e-mail**: toda conta criada por convite recebe um e-mail com
   link `/verificar-email/<token>` (válido por 24 h). Enquanto não confirmado,
   o painel mostra apenas a tela "confirme seu e-mail".
   Contas antigas são marcadas como confirmadas na migração, para ninguém ficar
   trancado para fora.
4. **Perfil**: só ADMIN e OWNER alteram papel (`member:changeRole`, já existe).
5. **Workspace por pessoa**: novo modelo `WorkspaceMember` (pessoa + workspace +
   papel). Quem não é ADMIN/OWNER só vê workspaces em que está. ADMIN e OWNER
   veem todos. Quem pode adicionar pessoas a um workspace: GESTOR ou acima
   (`workspace:update`). Na migração, todo membro atual entra em todos os
   workspaces da organização, para não perder acesso que já tinha.
6. **Organizações por pessoa**: uma pessoa pode ter vários vínculos
   (`OrganizationMember`, que já é N:N). A sessão guarda a organização ativa,
   que a pessoa troca no menu da conta. Tela "Organizações": listar, criar,
   renomear (OWNER/ADMIN), trocar e sair.

## Limites desta etapa (ficam explícitos)

- O papel por workspace é gravado e exibido, mas a permissão de cada ação ainda
  usa o papel da organização. Limitar ações pelo papel do workspace é a próxima etapa.
- Sem `RESEND_API_KEY` não há envio de e-mail. Nesse caso o link de convite e o
  de confirmação aparecem para quem convidou / para a própria pessoa copiar.

## Etapas (uma branch, um commit por etapa)

1. Schema e migração: `WorkspaceMember`, `Invitation`, campos de confirmação em `User`.
2. Visibilidade por workspace nos serviços e páginas (lista, árvore, visão geral, workflows).
3. Gerenciar pessoas de um workspace (adicionar/remover, papel).
4. Convites (qualquer membro), tela de aceite e cadastro por convite.
5. Confirmação de e-mail (envio, link, bloqueio do painel até confirmar).
6. Organizações: sessão com organização ativa, troca, criar/renomear/sair.
7. Testes de integração de cada regra e checagem de tipos.

## Status

- [x] 1. Schema e migração (`20261229160000_convites_workspace_membros`): `WorkspaceMember`, `Invitation`, campos de confirmação em `User`. Migração preenche dados existentes.
- [x] 2. Visibilidade por workspace em listagens, árvore, visão geral, workflows e páginas por id.
- [x] 3. Pessoas de um workspace: GESTOR+ adiciona e remove (entra como convidado); ADMIN e OWNER mudam o papel.
- [x] 4. Convites por qualquer membro; aceite por conta existente; cadastro próprio pelo link (`/convite/<token>`).
- [x] 5. Confirmação de e-mail (`/verificar-email/<token>`); o painel fica bloqueado até confirmar, quando há serviço de e-mail configurado.
- [x] 6. Organizações: a sessão tem organização ativa, troca pelo menu da conta, criar, renomear (ADMIN/OWNER) e sair (sem deixar a organização sem OWNER).
- [x] 7. Testes de integração de cada regra; suíte completa passa.

### Lacunas de acesso fechadas (segunda etapa)

- Papel efetivo no workspace: quem não é ADMIN/OWNER age com o menor entre o papel da organização e o do workspace. ADMIN e OWNER mantêm o papel da organização em todos os workspaces.
- Ações de escrita (workspace, espaço, pasta, workflow, fase, etapa, automação, caso, tarefa, comentário, anexo, dependência) checam a permissão no workspace do item. Quem não vê o workspace recebe "sem permissão".
- Leituras: páginas de workflow e de tarefa, detalhe da tarefa, Gantt, exportação CSV, busca global, "Meu trabalho" e carga de trabalho só mostram o que a pessoa vê.
- Quem cria a pasta padrão de uma organização, ao criar um workflow sem pasta escolhida, entra no workspace dela como gestor.

### Fora desta etapa (decisões a confirmar)

- API v1 e webhooks: as chaves de API agem para a organização inteira, como configuradas por um administrador. Não passam pelo filtro de workspace.
- Avisos (notificações): continuam filtrados pelos grupos, não pelo workspace.
- Inovação (boards, ideias, casos de negócio, ferramentas) e modelos de formulário não pertencem a um workspace; continuam pelo papel da organização.

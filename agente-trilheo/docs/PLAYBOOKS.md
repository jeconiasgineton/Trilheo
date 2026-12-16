# Playbooks e sistemas: como ensinar uma nova tarefa ou um novo sistema

O agente separa três coisas:

| O quê | Onde fica | Contém |
|---|---|---|
| **Perfil** (`playbooks/perfis/<perfil>.yaml`) | repositório | como operar um *tipo* de sistema web: seletores do login e dos campos. **Sem URL e sem credencial.** |
| **Tarefa** (`playbooks/tarefas/<tarefa>.yaml`) | repositório | os passos a executar a partir de um PDF. **Sem URL.** |
| **Sistema e tarefa configurados** (`%APPDATA%\AgenteTrilheo\agente.yaml`) | máquina do usuário | URL do sistema, usuário, ambiente, e a URL da tela de cada tarefa |
| **Senha** | Credential Manager do Windows | a senha de cada sistema |

Assim, o mesmo perfil serve a vários sistemas cadastrados, e nenhuma URL ou credencial vai para o código.

## Perfil (`playbooks/perfis/trilheo.yaml`)

```yaml
perfil: trilheo
login:                       # opcional: sem bloco login, o agente não faz login
  status: a_confirmar        # precisa virar 'confirmado' antes de executar
  usuario: {principal: {rotulo: "E-mail"}, alternativo: {papel: textbox, nome: "E-mail"}}
  senha:   {principal: {rotulo: "Senha"}}
  entrar:  {principal: {papel: button, nome: "Entrar"}}
seletores:
  botao_salvar: {papel: button, nome: "Salvar"}
```

Se um playbook tiver `url`, `url_base`, `destino` ou `dominios`, ou qualquer URL literal, o carregador **recusa** o arquivo. Use `{tarefa.url}`.

## Tarefa (`playbooks/tarefas/<tarefa>.yaml`)

```yaml
tarefa: checklist_carga_descarga
perfil: trilheo                # qual perfil sabe operar o sistema
status: rascunho               # 'confirmado' só pelo treinamento
gatilho:
  padrao_nome: "*.pdf"
modelo_documento: checklist_carga_descarga   # extrator de PDF (código)
campos_obrigatorios: [motorista, placa, data, situacao, itens]
sucesso:
  tipo: texto
  valor: "Checklist salvo com sucesso"
passos:
  - id: abrir_tela
    acao: navegar
    url: "{tarefa.url}"        # tela configurada para esta tarefa
    status: confirmado
    verificacao: {tipo: nenhuma}
  - id: preencher_placa
    acao: preencher
    alvo:
      principal: {rotulo: "Placa"}
      alternativo: {placeholder: "Placa"}
    valor: "{pdf.placa}"
    status: confirmado
    verificacao: {tipo: valor, valor: "{pdf.placa}", alvo: {principal: {rotulo: "Placa"}}}
```

### Campos de cada passo

| Campo | Obrigatório | Descrição |
|---|---|---|
| `id` | sim (único) | identificador do passo |
| `acao` | sim | `navegar`, `preencher`, `clicar`, `marcar`, `selecionar`, `anexar_arquivo`, `aguardar`, `verificar` |
| `alvo` | conforme a ação | `principal` e `alternativo`, cada um com **um** tipo de seletor |
| `valor` | conforme a ação | texto, placeholder do PDF, ou booleano (em `marcar`) |
| `url` | em `navegar` | placeholder `{tarefa.url}` (ou `{sistema.url}`). URL literal não é aceita |
| `verificacao` | **sim** (use `tipo: nenhuma` se não houver) | `nenhuma`, `texto`, `visivel`, `url_contem`, `valor`, `marcado` |
| `para_cada` | não | repete o passo por item de `pdf.itens` (use `{item.texto}` e `{item.marcado}`) |
| `envio` | não | `true` marca o passo que efetiva o envio. No modo `testar` ele é suprimido |
| `status` | sim | `a_confirmar` bloqueia a execução. `confirmado` libera |

### Seletores (ordem de preferência)

1. `testid: campo-placa` (`data-testid`)
2. `papel: button` + `nome: Salvar` (role + nome acessível)
3. `rotulo: "Placa"` (label associado ao campo)
4. `texto: "Salvar"`
5. `placeholder: "Placa"`
6. `css: "input[type=file]"` (último recurso)

Se o seletor principal achar mais de um elemento visível, o passo para. Não preenche um campo qualquer.

### Placeholders

| Placeholder | Valor |
|---|---|
| `{pdf.motorista}` `{pdf.placa}` | dados extraídos do PDF |
| `{pdf.data}` / `{pdf.data_br}` | data ISO `2026-03-03` / `03/03/2026` |
| `{pdf.situacao}` | `APROVADO` ou `REPROVADO` |
| `{pdf.caminho}` | caminho do PDF original (para anexar) |
| `{pdf.itens[0].marcado}` | booleano do item de índice 0 |
| `{item.texto}` `{item.marcado}` | dentro de `para_cada: pdf.itens` |
| `{tarefa.url}` | URL da tela (configuração local) |
| `{sistema.url}` | URL base do sistema (configuração local) |
| `{segredo.usuario}` `{segredo.senha}` | credenciais do sistema em execução (senha nunca é gravada em log) |

## Configuração local: sistemas e tarefas

Os comandos gravam tudo:

```bash
agente configurar                                  # cria agente.yaml, cadastra sistemas e a chave da API
agente sistemas adicionar --nome sistema-a-teste --perfil trilheo --url https://... --usuario op@...
agente sistemas listar
agente sistemas senha --nome sistema-a-teste      # troca a senha (Credential Manager)
agente sistemas remover --nome sistema-a-teste
```

A tela de cada tarefa é definida no treinamento (`--url`) e fica gravada em `tarefas:` do `agente.yaml`.
Um sistema só é usado se a URL dele estiver cadastrada: a allowlist do navegador é formada **só** pelos domínios
dos sistemas cadastrados (mais `seguranca.dominios_extras`, se houver).

## Fluxo para uma nova tarefa ou sistema

1. Cadastre o sistema com `agente sistemas adicionar`. Se o tipo de tela for novo, crie `perfis/<perfil>.yaml` (login e seletores comuns).
2. Treine: `agente treinar --sistema <nome> --tarefa <tarefa> --url <tela> [--arquivo <pdf de amostra>] [--descricao "..."]`.
3. Revise `playbooks/tarefas/<tarefa>.rascunho.yaml` e troque o `status` de cada passo para `confirmado`.
4. Confirme: `agente treinar --tarefa <tarefa> --confirmar`.
5. Teste sem envio: `agente testar --tarefa <tarefa> --arquivo <pdf>`. Só depois, com `--enviar`.

## Limite atual (honesto)

- Um novo **sistema** ou uma nova **tarefa** com o **mesmo tipo de documento** não exige código: é configuração e treinamento.
- Um **tipo de documento** novo (outro layout de PDF) exige um extrator em `agente_trilheo/documentos/`, registrado em `MODELOS`.

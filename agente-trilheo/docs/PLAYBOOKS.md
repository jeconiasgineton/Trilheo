# Playbooks: como ensinar uma nova tarefa ou sistema (sem reescrever o código)

Um **sistema** descreve onde fica o sistema web, como fazer login e quais domínios podem ser acessados.
Uma **tarefa** descreve o que fazer num sistema, a partir de um PDF: gatilho, passos e critério de sucesso.
Ambos são YAML em `playbooks/sistemas/` e `playbooks/tarefas/`.

## Sistema (`playbooks/sistemas/<nome>.yaml`)

```yaml
sistema: trilheo
url_base: https://trilheo.vercel.app/
dominios:               # allowlist: qualquer outro domínio é bloqueado pelo navegador
  - trilheo.vercel.app
login:                  # opcional
  status: a_confirmar   # precisa virar 'confirmado' antes de executar
  url: https://trilheo.vercel.app/login
  usuario: {principal: {rotulo: "E-mail"}}
  senha:   {principal: {rotulo: "Senha"}}
  entrar:  {principal: {papel: button, nome: "Entrar"}}
  segredos: {usuario: trilheo.usuario, senha: trilheo.senha}   # nomes no Credential Manager
```

O login só é feito quando o formulário de login aparece. Se a sessão já estiver autenticada, nada acontece.

## Tarefa (`playbooks/tarefas/<nome>.yaml`)

```yaml
tarefa: checklist_carga_descarga
sistema: trilheo
status: rascunho            # 'confirmado' só pelo treinamento (agente treinar --confirmar)
gatilho:
  padrao_nome: "*.pdf"      # quais arquivos da pasta monitorada disparam a tarefa
modelo_documento: checklist_carga_descarga   # extrator de PDF (código) que lê os campos
campos_obrigatorios: [motorista, placa, data, situacao, itens]
destino:
  url: https://trilheo.vercel.app/trilheo-deploy-test/forms/cmtxw74y000051046mevyafdo
  ambiente: teste           # teste | producao (produção exige permitir_producao no agente.yaml)
sucesso:                    # como provar que o envio deu certo
  tipo: texto
  valor: "Checklist salvo com sucesso"
passos:
  - id: preencher_placa
    acao: preencher
    descricao: "Placa do veículo"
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
| `valor` | conforme a ação | texto fixo, placeholder do PDF, ou booleano (em `marcar`) |
| `url` | em `navegar` | precisa estar nos `dominios` do sistema |
| `verificacao` | **sim** (use `tipo: nenhuma` se não houver) | `nenhuma`, `texto`, `visivel`, `url_contem`, `valor`, `marcado` |
| `para_cada` | não | repete o passo para cada item de `pdf.itens` (dentro do alvo use `{item.texto}`, no valor `{item.marcado}`) |
| `envio` | não | `true` marca o passo que efetiva o envio. No modo `testar` ele é suprimido |
| `status` | sim | `a_confirmar` bloqueia a execução. `confirmado` libera |

### Seletores aceitos (ordem de preferência)

1. `testid: campo-placa` (`data-testid`)
2. `papel: button` + `nome: Salvar` (role + nome acessível)
3. `rotulo: "Placa"` (label associado ao campo)
4. `texto: "Salvar"`
5. `placeholder: "Placa"`
6. `css: "input[type=file]"` (último recurso)

Se o principal encontrar mais de um elemento visível, o passo para (não preenche "um dos" campos).

### Placeholders

| Placeholder | Valor |
|---|---|
| `{pdf.motorista}` `{pdf.placa}` | dados extraídos do PDF |
| `{pdf.data}` | data ISO `2026-03-03` |
| `{pdf.data_br}` | data `03/03/2026` |
| `{pdf.situacao}` | `APROVADO` ou `REPROVADO` |
| `{pdf.caminho}` | caminho do PDF original (para anexar) |
| `{pdf.itens[0].marcado}` | booleano do item de índice 0 |
| `{item.texto}` `{item.marcado}` | dentro de `para_cada: pdf.itens` |
| `{segredo.trilheo.senha}` | valor do Credential Manager (nunca gravado em log) |

## Fluxo de criação

1. Crie `playbooks/sistemas/<sistema>.yaml` (se ainda não existir).
2. Rode o treinamento: `agente treinar --sistema <sistema> --tarefa <tarefa> [--arquivo <pdf de amostra>] [--url <tela>] [--descricao "ordem em linguagem natural"]`.
3. Revise `<tarefa>.rascunho.yaml`, troque `status` de cada passo para `confirmado`.
4. `agente treinar --tarefa <tarefa> --confirmar` gera `<tarefa>.yaml` executável.
5. `agente testar --tarefa <tarefa> --arquivo <pdf>` (dry run). Só depois, `--enviar`.

## Limite atual (honesto)

- Um **sistema** novo ou uma **tarefa** nova com o **mesmo tipo de documento** não exige código: é só playbook.
- Um **tipo de documento** novo (outro layout de PDF) exige um extrator em `agente_trilheo/documentos/`, registrado em `MODELOS`. Um extrator genérico guiado por configuração é uma evolução possível, mas não foi feita.

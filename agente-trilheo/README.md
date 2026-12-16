# Agente Trilheo

Agente autônomo para **Windows 10/11** que monitora uma pasta, lê PDFs de checklist e preenche o formulário correspondente no **Trilheo**, anexando o PDF original ao final.

> **Status: fase 1 (estrutura, núcleo e modo de treinamento), multissistema.** Nenhuma URL ou credencial está no código: sistemas, URLs e usuários ficam na configuração local do agente; as senhas no Credential Manager. Nenhuma ação foi executada contra sistema real.

## Estrutura

```
agente-trilheo/
├─ agente_trilheo/          núcleo do agente
│  ├─ cli.py                comandos: configurar, treinar, testar, executar, extrair, registro...
│  ├─ monitor.py            varredura da pasta (estabilidade, ignora temporários)
│  ├─ registro.py           SQLite: SHA-256 de cada PDF processado (processa uma única vez)
│  ├─ politica.py           permissões: ler só a pasta; escrever só _erro/_processados; allowlist
│  ├─ configuracao.py       agente.yaml local: sistemas (URL, perfil, usuário) e tarefas (URL da tela)
│  ├─ segredos.py           senhas por sistema no Credential Manager (keyring)
│  ├─ documentos/           extratores de PDF por modelo (checklist_carga_descarga)
│  ├─ playbook/             leitura/validação de YAML e resolução de placeholders
│  ├─ navegador/            Playwright: sessão com allowlist, seletores, login, executor, gravador
│  ├─ treinamento/          gravação -> rascunho; linguagem natural via Claude
│  ├─ servico/              processador (fluxo completo), execução, laço do monitor
│  └─ agente/sdk.py         ponte para o Claude Agent SDK
├─ playbooks/
│  ├─ perfis/trilheo.yaml                     perfil de sistema (sem URL, sem credencial)
│  └─ tarefas/checklist_carga_descarga.yaml   (rascunho: passos "a_confirmar", sem URL)
├─ config/agente.exemplo.yaml   (exemplo com placeholders)
├─ tests/                   71 testes (inclui Chromium real contra páginas locais)
├─ build/                   PyInstaller (agente.spec), build.ps1, instalador Inno Setup
└─ docs/PLAYBOOKS.md        como ensinar novas tarefas e sistemas em YAML
```

## Desenvolvimento (qualquer SO com Python 3.11+)

```bash
cd agente-trilheo
python -m venv .venv
.venv/bin/pip install -r requirements-dev.txt     # Windows: .venv\Scripts\pip
python -m playwright install chromium             # só para os testes de navegador
python -m pytest -q
```

Testes com Chromium real rodam quando `AGENTE_CHROMIUM_PATH` aponta para um Chromium (ou `AGENTE_TESTES_NAVEGADOR=1`). Sem isso, eles são pulados. Os testes usam páginas locais em `tests/fixtures/paginas/`, **nunca** o Trilheo.

## Configuração (sistemas que o agente acessa)

A configuração fica por usuário em `%APPDATA%\AgenteTrilheo\agente.yaml`. Cadastre pelos comandos (eles gravam o arquivo):

```bash
agente.exe configurar                       # cria o agente.yaml, cadastra sistemas e a chave da API
agente.exe sistemas adicionar --nome sistema-a --perfil trilheo --url https://endereco-do-sistema/ --usuario operador@empresa
agente.exe sistemas listar
agente.exe sistemas senha --nome sistema-a  # troca a senha
agente.exe sistemas remover --nome sistema-a
agente.exe validar-playbooks                # valida perfis, tarefas e configuração (não executa nada)
```

- **URL e usuário** ficam no `agente.yaml`. **A senha** fica no Credential Manager (não em texto puro).
- **Chave da API Anthropic:** variável `ANTHROPIC_API_KEY` ou o Credential Manager (`agente configurar`).
- A **allowlist** do navegador é formada só pelos domínios dos sistemas cadastrados. Não há domínio fixo.
- Modelo de exemplo em `config/agente.exemplo.yaml`.

## Treinamento (faça isto antes de qualquer envio)

O treinamento abre o Chromium **visível**. Você faz no sistema o que deve ser feito, e o agente grava. Ao terminar, pressione Enter no terminal.

```bash
# 1) Gravação, usando um PDF de amostra para o agente reconhecer os valores (placa, nome...)
agente.exe treinar --sistema sistema-a --tarefa checklist_carga_descarga --url https://endereco-da-tela/ --arquivo "C:\Projetos\Trilheo\Modelos de formularios testes\amostra.pdf"

# 2) (Opcional) complemento em linguagem natural, que ordena os passos
agente.exe treinar --sistema sistema-a --tarefa checklist_carga_descarga --sem-gravacao --descricao "primeiro preencha a placa, depois o nome, depois a data, depois marque os itens e anexe o PDF"

# 3) Revise playbooks\tarefas\checklist_carga_descarga.rascunho.yaml e troque o status de cada passo para confirmado.
# 4) Confirme: gera playbooks\tarefas\checklist_carga_descarga.yaml
agente.exe treinar --tarefa checklist_carga_descarga --confirmar
```

Regras do treinamento:
- Senha digitada na gravação **não** é guardada: vira `{segredo.senha}` (a do sistema em execução).
- A URL da tela informada em `--url` é salva na configuração da tarefa (`tarefas:` do agente.yaml); no playbook vira `{tarefa.url}`.
- Um campo preenchido com o mesmo valor do PDF de amostra vira placeholder (ex.: `{pdf.placa}`).
- Os itens do checklist viram **um** passo `para_cada: pdf.itens`, com seletor templado (`{item.texto}`).
- Um clique em Salvar/Enviar é marcado como passo de envio.

## Execução

```bash
# Dry run: preenche tudo, anexa o PDF, NÃO clica em Salvar
agente.exe testar --tarefa checklist_carga_descarga --arquivo "C:\Projetos\Trilheo\Modelos de formularios testes\X.pdf"

# Envio real (pede a palavra ENVIAR; respeita o ambiente da tarefa)
agente.exe testar --tarefa checklist_carga_descarga --arquivo "...X.pdf" --enviar

# Modo serviço: monitora a pasta e processa PDFs novos ou alterados
agente.exe executar

# Um PDF só, uma vez
agente.exe executar --tarefa checklist_carga_descarga --arquivo "...X.pdf"

# Registro de processados (liberar só depois de conferir no Trilheo)
agente.exe registro --listar
agente.exe registro --liberar <prefixo_do_sha256>
```

### O que acontece com cada PDF

1. **Detecção:** só `.pdf`. Ignora `.tmp`, `.crdownload`, `.part` e `~$...`. Só entrega quando tamanho e data de modificação ficaram estáveis por `estabilidade_s` e o arquivo pode ser lido.
2. **Deduplicação:** o registro SQLite usa o SHA-256. O mesmo conteúdo nunca é enviado duas vezes, mesmo com outro nome. Um PDF **alterado** conta como novo.
3. **Extração e validação:** motorista, placa, data, situação e itens. Campo faltando = **não envia**, o arquivo vai para `_erro` com o motivo.
4. **Tarefa não confirmada:** o PDF fica no lugar, sem registro, e é processado depois da confirmação. Não vai para `_erro`.
5. **Execução:** até `tentativas` (padrão 2). **Se o envio já tiver acontecido, não há nova tentativa**, para não duplicar o formulário no Trilheo. Nesse caso o motivo pede para conferir no Trilheo.
6. **Destino:** sucesso move o PDF para `_processados` (nunca apaga). Falha move para `_erro`. Motivo e campos vão para o log.

## Segurança e permissões

- **Leitura:** só a pasta monitorada. **Escrita:** só `_erro` e `_processados`. Ambos são verificados no código.
- **Rede:** o navegador bloqueia qualquer domínio fora dos sistemas cadastrados. A verificação é em cada requisição.
- **Ambiente:** envio só para ambiente `teste`. Produção fica bloqueada até `permitir_producao: true`.
- **Segredos:** senhas no Credential Manager, por sistema. Nunca em YAML, código, instalador ou log. A chave da Anthropic vem de `ANTHROPIC_API_KEY` ou do Credential Manager.
- **Log:** `%APPDATA%\AgenteTrilheo\logs\agente.log`, com rotação (5 MB x 10). CPF e CNH são mascarados, o nome do motorista aparece abreviado (`Carlos E. L.`), e valores de segredo viram `***`.
- **Nada é apagado.** Erros e sucessos são movimentos de arquivo.

## Claude e a arquitetura

- **Loop de execução:** determinístico. O playbook dita a ordem, o que dá previsibilidade e facilita a conferência antes do envio.
- **Claude Agent SDK:** usado para interpretar a descrição em linguagem natural no treinamento (`treinar --descricao`), sem ferramentas e sem acesso ao computador. A saída é validada antes de ser usada. Se falhar, o rascunho fica só com a gravação.
- **Modelo:** `modelo_claude` no `agente.yaml` (padrão `claude-haiku-5-5`).

Para ensinar outra tarefa ou outro sistema sem reescrever código, veja [docs/PLAYBOOKS.md](docs/PLAYBOOKS.md).

## Build e instalador (Windows)

Requisitos de build: Python 3.11+ e [Inno Setup 6](https://jrsoftware.org/isinfo.php).

```powershell
powershell -ExecutionPolicy Bypass -File build\build.ps1
```

O script roda os testes, baixa o Chromium do Playwright para `build\saida\navegadores`, gera `build\saida\agente\agente.exe` (PyInstaller, modo pasta) e, depois, `build\saida\AgenteTrilheo-Setup-0.1.0.exe`.

O instalador:
- instala em `Program Files\AgenteTrilheo`;
- cria `C:\Projetos\Trilheo`, `...\_erro` e `...\_processados`;
- pede o cadastro do(s) sistema(s) e a chave da API no console (senhas no Credential Manager do usuário);
- registra, se marcado, a tarefa agendada `AgenteTrilheo` no logon do usuário (`agente tarefa-agendada`). A desinstalação remove a tarefa.
- não copia nenhuma URL nem senha: a configuração é feita no `agente configurar`, por usuário.

## Pendências e o que depende do treinamento

**Dependem de você (treinamento e confirmação):**
- Cadastrar o sistema de **teste** (URL, usuário e senha) com `agente sistemas adicionar`, e confirmar que é de teste antes de qualquer execução.
- Treinar a tela do checklist (`agente treinar --sistema ... --tarefa ... --url ...`). Hoje todos os 8 passos estão `a_confirmar`, por isso nada roda.
- Confirmar a semântica dos itens: presume-se que `[X]` no PDF = caixa marcada no formulário, e que `[X] Sim` = conforme. A conferir com os PDFs reais.
- Confirmar o formato da data que o formulário aceita (`dd/mm/aaaa` ou `aaaa-mm-dd`).
- Confirmar a mensagem de sucesso exibida pelo sistema (`sucesso`).
- Confirmar os seletores do login do perfil `trilheo` (marcados como a confirmar).
- Enviar os **10 PDFs reais** (5 aprovados, 5 reprovados). **Não estão no repositório.** Os 10 usados nos testes são **sintéticos** (`tests/fixtures/gerar_checklists.py`). A extração precisa ser conferida contra os reais.

**Não verificado neste ambiente (Linux):**
- Execução em **Windows 10/11 limpo ou VM**: keyring/Credential Manager, `schtasks`, PyInstaller e Inno Setup **não foram executados**.
- Build do executável com o **CLI do Claude Agent SDK** empacotado (`claude_agent_sdk/_bundled`): confirmar que o `agente.exe` gerado roda `treinar --descricao`.
- Interface gráfica do Chromium em modo visível no Windows (os testes usam headless).

**Não implementado nesta fase:**
- Recuperação por agente: se um seletor falhar, o Claude ainda não propõe um seletor alternativo. Hoje a falha vai para `_erro` com o motivo.
- Reconhecimento de PDFs com OCR (PDF digitalizado é recusado).
- Interface de confirmação de envio além do terminal.

; Instalador do Agente Trilheo (Inno Setup 6). Gerado por build\build.ps1.
#define AppVersion "0.1.0"

[Setup]
AppId={{05772EDA-CE1E-4466-8BBA-D816A53C7B28}}
AppName=Agente Trilheo
AppVersion={#AppVersion}
AppPublisher=Trilheo
DefaultDirName={autopf}\AgenteTrilheo
DefaultGroupName=Agente Trilheo
DisableProgramGroupPage=yes
OutputDir=saida
OutputBaseFilename=AgenteTrilheo-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
WizardStyle=modern

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "iniciar_logon"; Description: "Iniciar o monitor automaticamente quando eu entrar no Windows"; GroupDescription: "Início automático:"

[Files]
; Programa, playbooks e Chromium (copiados pelo build.ps1 para saida\agente)
Source: "saida\agente\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
; Exemplo de configuração (referência). A configuração real fica por usuário em %APPDATA%\AgenteTrilheo.
Source: "saida\agente\agente.exemplo.yaml"; DestDir: "{app}"; Flags: ignoreversion

[Dirs]
; Pastas de trabalho pedidas no escopo
Name: "C:\Projetos\Trilheo"
Name: "C:\Projetos\Trilheo\Modelos de formularios testes"
Name: "C:\Projetos\Trilheo\_erro"
Name: "C:\Projetos\Trilheo\_processados"

[Icons]
Name: "{group}\Configurar sistemas e chave da API"; Filename: "{app}\agente.exe"; Parameters: "configurar"; WorkingDir: "{app}"
Name: "{group}\Desinstalar Agente Trilheo"; Filename: "{uninstallexe}"

[Run]
; Cadastro de sistemas (URL, login) e da chave da API. Senhas vão para o Credential Manager.
; runasoriginaluser: a configuração e as senhas ficam no perfil do usuário comum, não no da conta de administrador.
Filename: "{app}\agente.exe"; Parameters: "configurar"; WorkingDir: "{app}"; Description: "Cadastrar sistemas e a chave da API Anthropic"; Flags: runasoriginaluser waituntilterminated postinstall skipifsilent
; Início automático no logon (tarefa agendada do próprio usuário, sem privilégio elevado)
Filename: "{app}\agente.exe"; Parameters: "tarefa-agendada"; WorkingDir: "{app}"; Flags: runasoriginaluser waituntilterminated runhidden; Tasks: iniciar_logon

[UninstallRun]
Filename: "{app}\agente.exe"; Parameters: "tarefa-agendada --remover"; WorkingDir: "{app}"; Flags: runhidden waituntilterminated; RunOnceId: "RemoverTarefa"

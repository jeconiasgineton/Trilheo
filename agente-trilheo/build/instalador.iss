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
; Configuração inicial: só se ainda não existir (não sobrescreve ajustes existentes)
Source: "saida\agente\agente.exemplo.yaml"; DestDir: "{app}"; DestName: "agente.yaml"; Flags: onlyifdoesntexist

[Dirs]
; Pastas de trabalho pedidas no escopo
Name: "C:\Projetos\Trilheo"
Name: "C:\Projetos\Trilheo\Modelos de formularios testes"
Name: "C:\Projetos\Trilheo\_erro"
Name: "C:\Projetos\Trilheo\_processados"

[Icons]
Name: "{group}\Configurar credenciais do Agente"; Filename: "{app}\agente.exe"; Parameters: "--config ""{app}\agente.yaml"" configurar"; WorkingDir: "{app}"
Name: "{group}\Desinstalar Agente Trilheo"; Filename: "{uninstallexe}"

[Run]
; Credenciais e chave da API: pedidas no console e gravadas no Credential Manager do usuário que instala.
; runasoriginaluser: a gravação vai para o usuário comum, não para a conta de administrador do UAC.
Filename: "{app}\agente.exe"; Parameters: "--config ""{app}\agente.yaml"" configurar"; WorkingDir: "{app}"; Description: "Informar credenciais do Trilheo e chave da API Anthropic (obrigatório)"; Flags: runasoriginaluser waituntilterminated postinstall skipifsilent
; Início automático no logon (tarefa agendada do próprio usuário, sem privilégio elevado)
Filename: "{app}\agente.exe"; Parameters: "--config ""{app}\agente.yaml"" tarefa-agendada"; WorkingDir: "{app}"; Flags: runasoriginaluser waituntilterminated runhidden; Tasks: iniciar_logon

[UninstallRun]
Filename: "{app}\agente.exe"; Parameters: "tarefa-agendada --remover"; WorkingDir: "{app}"; Flags: runhidden waituntilterminated; RunOnceId: "RemoverTarefa"

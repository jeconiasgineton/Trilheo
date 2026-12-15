<#
.SYNOPSIS
  Gera o executável (PyInstaller), copia playbooks e o Chromium, roda os testes e monta o instalador (Inno Setup).
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File build\build.ps1
  powershell -ExecutionPolicy Bypass -File build\build.ps1 -SemInstalador
#>
param([switch]$SemInstalador, [switch]$SemTestes)
$ErrorActionPreference = 'Stop'

$raiz = Split-Path -Parent $PSScriptRoot
Set-Location $raiz
$py = Join-Path $raiz '.venv\Scripts\python.exe'

if (-not (Test-Path $py)) {
    python -m venv .venv
    & $py -m pip install --upgrade pip
    & $py -m pip install -r requirements-dev.txt pyinstaller
}

if (-not $SemTestes) {
    & $py -m pytest -q
    if ($LASTEXITCODE -ne 0) { throw 'Testes falharam: build interrompido.' }
}

# 1) Chromium do Playwright fica na pasta de build e será empacotado junto
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $raiz 'build\saida\navegadores'
& $py -m playwright install chromium
if ($LASTEXITCODE -ne 0) { throw 'Falha ao baixar o Chromium do Playwright.' }

# 2) Executável
& $py -m PyInstaller build\agente.spec --noconfirm --distpath build\saida --workpath build\tmp
if ($LASTEXITCODE -ne 0) { throw 'PyInstaller falhou.' }

# 3) Arquivos ao lado do executável (o agente os procura em pasta_raiz_app)
Copy-Item -Recurse -Force playbooks build\saida\agente\playbooks
Copy-Item -Recurse -Force $env:PLAYWRIGHT_BROWSERS_PATH build\saida\agente\navegadores
Copy-Item -Force config\agente.exemplo.yaml build\saida\agente\agente.exemplo.yaml

Write-Host 'Executável pronto em build\saida\agente\agente.exe'

# 4) Instalador
if (-not $SemInstalador) {
    $iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") |
        Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $iscc) { throw 'Inno Setup 6 não encontrado. Instale em https://jrsoftware.org/isinfo.php' }
    & $iscc build\instalador.iss
    if ($LASTEXITCODE -ne 0) { throw 'Inno Setup falhou.' }
    Write-Host 'Instalador pronto em build\saida\AgenteTrilheo-Setup-0.1.0.exe'
}

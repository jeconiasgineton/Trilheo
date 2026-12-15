# PyInstaller (modo pasta). Gera build/saida/agente/agente.exe
# Rodar via build/build.ps1 (não diretamente), para também copiar playbooks e navegador.
# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_all

datas, binaries, hiddenimports = [], [], []
# claude_agent_sdk traz o CLI em claude_agent_sdk/_bundled: collect_all inclui esses arquivos.
for pacote in ("claude_agent_sdk", "playwright", "pdfplumber", "pdfminer", "keyring"):
    d, b, h = collect_all(pacote)
    datas += d
    binaries += b
    hiddenimports += h
hiddenimports += ["keyring.backends.Windows"]

a = Analysis(
    ["../agente_trilheo/__main__.py"],
    pathex=[".."],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=["tkinter", "matplotlib", "pytest"],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="agente",
    console=True,  # comandos de treinamento/configuração usam o terminal
    upx=False,
)
coll = COLLECT(exe, a.binaries, a.datas, strip=False, upx=False, name="agente")

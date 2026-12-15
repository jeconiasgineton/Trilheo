"""Registro SQLite de arquivos processados.

Cada arquivo é identificado pelo SHA-256 do conteúdo: o mesmo PDF nunca é enviado duas vezes.
Um PDF alterado (novo hash) conta como arquivo novo.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from agente_trilheo import caminhos

STATUS_PROCESSANDO = "processando"
STATUS_CONCLUIDO = "concluido"
STATUS_ERRO = "erro"
STATUS_IGNORADO = "ignorado"
STATUS_INTERROMPIDO = "interrompido"
STATUS_BLOQUEANTES = (STATUS_PROCESSANDO, STATUS_CONCLUIDO, STATUS_IGNORADO, STATUS_ERRO, STATUS_INTERROMPIDO)


@dataclass(frozen=True)
class RegistroArquivo:
    sha256: str
    nome: str
    caminho: str
    tarefa: str | None
    status: str
    motivo: str | None
    atualizado_em: str


class RegistroProcessados:
    def __init__(self, caminho: Path | None = None) -> None:
        self._caminho = caminho or caminhos.caminho_registro()
        self._caminho.parent.mkdir(parents=True, exist_ok=True)
        self._con = sqlite3.connect(self._caminho)
        self._con.row_factory = sqlite3.Row
        self._con.execute(
            """CREATE TABLE IF NOT EXISTS arquivos (
                   sha256 TEXT PRIMARY KEY,
                   nome TEXT NOT NULL,
                   caminho TEXT NOT NULL,
                   tarefa TEXT,
                   status TEXT NOT NULL,
                   motivo TEXT,
                   criado_em TEXT NOT NULL,
                   atualizado_em TEXT NOT NULL)"""
        )
        self._con.commit()

    def fechar(self) -> None:
        self._con.close()

    def __enter__(self) -> "RegistroProcessados":
        return self

    def __exit__(self, *exc) -> None:
        self.fechar()

    def _agora(self) -> str:
        return datetime.now().isoformat(timespec="seconds")

    def obter(self, sha256: str) -> RegistroArquivo | None:
        linha = self._con.execute("SELECT * FROM arquivos WHERE sha256 = ?", (sha256,)).fetchone()
        if linha is None:
            return None
        return RegistroArquivo(
            sha256=linha["sha256"],
            nome=linha["nome"],
            caminho=linha["caminho"],
            tarefa=linha["tarefa"],
            status=linha["status"],
            motivo=linha["motivo"],
            atualizado_em=linha["atualizado_em"],
        )

    def ja_registrado(self, sha256: str) -> RegistroArquivo | None:
        """Qualquer registro existente impede reprocessamento automático (evita envio duplicado)."""
        return self.obter(sha256)

    def iniciar(self, sha256: str, nome: str, caminho: str, tarefa: str) -> None:
        agora = self._agora()
        self._con.execute(
            """INSERT INTO arquivos (sha256, nome, caminho, tarefa, status, motivo, criado_em, atualizado_em)
               VALUES (?, ?, ?, ?, ?, NULL, ?, ?)""",
            (sha256, nome, caminho, tarefa, STATUS_PROCESSANDO, agora, agora),
        )
        self._con.commit()

    def finalizar(self, sha256: str, status: str, motivo: str | None = None) -> None:
        self._con.execute(
            "UPDATE arquivos SET status = ?, motivo = ?, atualizado_em = ? WHERE sha256 = ?",
            (status, motivo, self._agora(), sha256),
        )
        self._con.commit()

    def registrar_ignorado(self, sha256: str, nome: str, caminho: str, motivo: str) -> None:
        agora = self._agora()
        self._con.execute(
            """INSERT OR IGNORE INTO arquivos (sha256, nome, caminho, tarefa, status, motivo, criado_em, atualizado_em)
               VALUES (?, ?, ?, NULL, ?, ?, ?, ?)""",
            (sha256, nome, caminho, STATUS_IGNORADO, motivo, agora, agora),
        )
        self._con.commit()

    def marcar_interrompidos(self) -> list[RegistroArquivo]:
        """Itens que ficaram 'processando' (queda de energia, crash) não são reenviados sozinhos."""
        linhas = self._con.execute(
            "SELECT sha256 FROM arquivos WHERE status = ?", (STATUS_PROCESSANDO,)
        ).fetchall()
        afetados = []
        for linha in linhas:
            self.finalizar(
                linha["sha256"],
                STATUS_INTERROMPIDO,
                "processamento interrompido; verificar no Trilheo antes de reenviar",
            )
            afetados.append(self.obter(linha["sha256"]))
        return [a for a in afetados if a is not None]

    def liberar(self, prefixo_sha: str) -> int:
        """Remove registro para permitir novo processamento (uso manual, após conferir no Trilheo)."""
        cur = self._con.execute("DELETE FROM arquivos WHERE sha256 LIKE ?", (prefixo_sha + "%",))
        self._con.commit()
        return cur.rowcount

    def listar(self, limite: int = 50) -> list[RegistroArquivo]:
        linhas = self._con.execute(
            "SELECT * FROM arquivos ORDER BY atualizado_em DESC LIMIT ?", (limite,)
        ).fetchall()
        return [
            RegistroArquivo(
                sha256=l["sha256"], nome=l["nome"], caminho=l["caminho"], tarefa=l["tarefa"],
                status=l["status"], motivo=l["motivo"], atualizado_em=l["atualizado_em"],
            )
            for l in linhas
        ]

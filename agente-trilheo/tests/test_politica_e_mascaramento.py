from __future__ import annotations

import logging

import pytest

from agente_trilheo.mascaramento import FiltroMascara, mascarar_nome, mascarar_texto, registrar_segredo
from agente_trilheo.politica import Politica, ViolacaoPolitica


def test_le_somente_a_pasta_monitorada(cfg_tmp):
    politica = Politica(cfg_tmp)
    dentro = cfg_tmp.pasta_monitorada / "a.pdf"
    fora = cfg_tmp.pasta_monitorada.parent / "outro.pdf"
    assert politica.pode_ler(dentro)
    assert not politica.pode_ler(fora)
    with pytest.raises(ViolacaoPolitica):
        politica.exigir_leitura(fora)


def test_escreve_somente_em_erro_e_processados(cfg_tmp):
    politica = Politica(cfg_tmp)
    assert politica.pode_escrever(cfg_tmp.pasta_erro / "x.pdf")
    assert politica.pode_escrever(cfg_tmp.pasta_processados / "x.pdf")
    assert not politica.pode_escrever(cfg_tmp.pasta_monitorada / "x.pdf")


def test_allowlist_vem_dos_sistemas_cadastrados(cfg_tmp):
    import dataclasses
    from agente_trilheo.configuracao import SistemaConfig

    cfg = dataclasses.replace(cfg_tmp, sistemas={
        "app": SistemaConfig(nome="app", perfil="p", url="https://app.exemplo.test/entrada", usuario="u"),
    })
    politica = Politica(cfg)
    assert cfg.dominios_permitidos == ("app.exemplo.test",)
    assert politica.dominio_permitido("https://app.exemplo.test/forms/x")
    assert politica.dominio_permitido("https://sub.app.exemplo.test/")
    assert not politica.dominio_permitido("https://app.exemplo.test.evil.com/")
    assert not politica.dominio_permitido("https://exemplo.com/")
    with pytest.raises(ViolacaoPolitica):
        politica.exigir_dominio("https://exemplo.com/")


def test_sem_sistemas_nada_e_permitido(cfg_tmp):
    import dataclasses
    politica = Politica(dataclasses.replace(cfg_tmp, sistemas={}, tarefas={}))
    assert not politica.dominio_permitido("https://qualquer.exemplo/")


def test_envio_bloqueado_fora_de_teste(cfg_tmp):
    politica = Politica(cfg_tmp)
    politica.exigir_envio("teste")
    with pytest.raises(ViolacaoPolitica):
        politica.exigir_envio("producao")


def test_mascara_cpf_e_cnh():
    assert mascarar_texto("CPF 123.456.789-09 ok") == "CPF ***.***.***-09 ok"
    # Número de 11 dígitos puro é ambíguo (CPF ou CNH): mascara-se como CPF, o caso mais conservador.
    saida = mascarar_texto("CNH 12345678901")
    assert "12345678901" not in saida
    assert saida.endswith("01")


def test_mascara_nome_sem_nome_completo():
    assert mascarar_nome("Carlos Eduardo Lima") == "Carlos E. L."
    assert mascarar_nome("Ana") == "A***"


def test_segredo_nunca_aparece_no_log(caplog):
    registrar_segredo("SenhaSuperSecreta123")
    logger = logging.getLogger("agente_trilheo.teste")
    logger.addFilter(FiltroMascara())
    with caplog.at_level(logging.INFO, logger="agente_trilheo.teste"):
        logger.info("login com %s", "SenhaSuperSecreta123")
    assert "SenhaSuperSecreta123" not in caplog.text
    assert "***" in caplog.text

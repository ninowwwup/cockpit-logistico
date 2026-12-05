# -*- coding: utf-8 -*-
"""Carrega robo/config.local.json (ignorado pelo git) com valores padrão."""
from __future__ import annotations

import copy
import json
import os
from pathlib import Path

PASTA_ROBO = Path(__file__).resolve().parent

PADRAO = {
    "github": {"token": "", "repo": "ninowwwup/cockpit-logistico", "branch": "main",
               "pasta_entrada": "cockpit-logistico/data/entrada",
               "arquivo_pedido": "cockpit-logistico/data/solicitacoes/extracao_sap.json",
               "arquivo_status": "cockpit-logistico/data/solicitacoes/extracao_sap_status.json"},
    "sap": {"usuario": "", "conexao_indice": 0, "sessao_indice": 0, "layout_vl06o": "",
            "exportacao": "pc",          # "pc" (arquivo local) ou "xxl" (planilha via Excel)
            "formato_pc": 0,             # radio do formato: 0 = sem conversão (texto c/ tabulação)
            "timeout_s": 300, "numero": "auto",  # auto | ptbr | en
            "manter_bruto": False},
    "pastas": {"saida": "saida", "logs": "logs"},
    "ciclo": {"intervalo_s": 120, "heartbeat_min": 30},
    "agendado": {"zsd042_dias_para_tras": 7, "vl06o_dias_para_frente": 7,
                 "usar_ultimos_intervalos_solicitados": False,
                 "espera_max_sap_min": 20},
    "excel": {"permitir_encerrar_excel_travado": False, "timeout_s": 120},
}


class ErroConfig(Exception):
    pass


def _mesclar(base: dict, extra: dict) -> dict:
    for k, v in extra.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            _mesclar(base[k], v)
        else:
            base[k] = v
    return base


def carregar(caminho=None) -> dict:
    caminho = Path(caminho) if caminho else PASTA_ROBO / "config.local.json"
    cfg = copy.deepcopy(PADRAO)
    if caminho.exists():
        try:
            _mesclar(cfg, json.loads(caminho.read_text(encoding="utf-8-sig")))
        except json.JSONDecodeError as e:
            raise ErroConfig(f"config.local.json inválido: {e}") from e
    elif caminho.name == "config.local.json":
        pass  # modos locais (--teste-parse) funcionam sem config
    tok = os.environ.get("COCKPIT_GITHUB_TOKEN")
    if tok:
        cfg["github"]["token"] = tok
    cfg["_caminho"] = str(caminho)
    for chave in ("saida", "logs"):
        p = Path(cfg["pastas"][chave])
        cfg["pastas"][chave] = str(p if p.is_absolute() else PASTA_ROBO / p)
    return cfg


def exigir_github(cfg: dict) -> None:
    if not cfg["github"]["token"]:
        raise ErroConfig("Token do GitHub ausente em config.local.json (github.token).")


def exigir_usuario_sap(cfg: dict) -> None:
    if not cfg["sap"]["usuario"]:
        raise ErroConfig("Usuário SAP ausente em config.local.json (sap.usuario) — necessário para a variante da ZSD042.")

# -*- coding: utf-8 -*-
"""Pedido/status de extração (formato do contrato) e controle de duplicidade."""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

ESTADOS = ("recebido", "extraindo", "enviando", "concluido", "erro")


def agora_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def montar_status(id_, estado, mensagem, transacoes=None, robo_visto_em=None) -> dict:
    assert estado in ESTADOS, estado
    agora = agora_iso()
    return {"id": id_, "estado": estado, "atualizado_em": agora, "mensagem": mensagem,
            "robo_visto_em": robo_visto_em or agora, "transacoes": transacoes or {}}


def id_agendado(agora: dt.datetime | None = None) -> str:
    return "agendado-" + (agora or dt.datetime.now()).strftime("%Y%m%d-%H%M")


def intervalos_do_pedido(pedido: dict) -> dict:
    """{'ZSD042': ('2026-12-01','2026-12-05'), ...} — ignora transações ausentes/incompletas."""
    out = {}
    for tx, v in (pedido.get("transacoes") or {}).items():
        tx = tx.upper()
        if tx in ("ZSD042", "VL06O") and isinstance(v, dict) and v.get("de") and v.get("ate"):
            out[tx] = (v["de"], v["ate"])
    return out


def intervalos_agendados(cfg_ag: dict, ultimos: dict | None, hoje: dt.date | None = None) -> dict:
    if cfg_ag.get("usar_ultimos_intervalos_solicitados") and ultimos:
        return {k: tuple(v) for k, v in ultimos.items()}
    hoje = hoje or dt.date.today()
    return {
        "ZSD042": ((hoje - dt.timedelta(days=int(cfg_ag["zsd042_dias_para_tras"]))).isoformat(), hoje.isoformat()),
        "VL06O": (hoje.isoformat(), (hoje + dt.timedelta(days=int(cfg_ag["vl06o_dias_para_frente"]))).isoformat()),
    }


def precisa_processar(pedido, id_local_processado, status_remoto) -> bool:
    """Um id de pedido é processado uma única vez."""
    if not pedido or not pedido.get("id"):
        return False
    if pedido["id"] == id_local_processado:
        return False
    if status_remoto and status_remoto.get("id") == pedido["id"] and status_remoto.get("estado") in ("concluido", "erro"):
        return False
    return True


class Estado:
    """Estado local persistido em saida/estado.json (último id, heartbeat, últimos intervalos)."""

    def __init__(self, pasta):
        self.arq = Path(pasta) / "estado.json"
        try:
            self.d = json.loads(self.arq.read_text(encoding="utf-8"))
        except Exception:
            self.d = {}

    def get(self, k, padrao=None):
        return self.d.get(k, padrao)

    def set(self, **kw):
        self.d.update(kw)
        self.arq.parent.mkdir(parents=True, exist_ok=True)
        self.arq.write_text(json.dumps(self.d, ensure_ascii=False, indent=2), encoding="utf-8")

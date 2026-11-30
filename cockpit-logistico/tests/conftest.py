"""Utilitários de teste: monta uma exportação sintética do Senior WMS."""
import json
import sys
from pathlib import Path

import pandas as pd
import pytest

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ / "pipeline"))

import cockpit  # noqa: E402

COLS = cockpit.COLUNAS_ESPERADAS


@pytest.fixture
def regras():
    return json.loads((RAIZ / "config" / "regras.json").read_text("utf-8"))


def linha(pedido, classif="B124_B110 - MIDEA", status="IMPORTADO", transp="BRASPRESS TRANSPORTES URGENTES LTDA",
          cad="29/11/2026 08:00:00", onda="", sep="", conf="", fat="", exp="", dest="CLIENTE TESTE", uni="1"):
    return {
        "Depositante": "SPRINGER CARRIER LTDA", "Pedido de Venda": pedido, "Nota Fiscal": "1",
        "Classificação Tipo Pedido": classif, "Destinatário": dest, "Onda": "", "Status": status,
        "Transportadora": transp, "Carga": "", "Qtde Uni": uni, "Qtde SKU": "1", "Qtde Volume": "1",
        "Cadastrada em": cad, "Emitido em": "", "Onda Gerada em": onda, "Separado em": sep,
        "Conferido em": conf, "Faturado em": fat, "Expedido em": exp,
    }


def bruto(linhas):
    return pd.DataFrame(linhas, columns=COLS).astype(object)


def csv_bytes(linhas):
    return bruto(linhas).to_csv(index=False).encode("utf-8")

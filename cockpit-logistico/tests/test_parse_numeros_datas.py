"""Datas ISO x BR, decimais e duplicidade de pedido."""
import io
from datetime import datetime

import pandas as pd
import pytest

from conftest import bruto, cockpit, linha


def test_xlsx_com_data_iso_nao_troca_dia_e_mes(regras):
    """Células de data do .xlsx chegam como '2026-05-12 00:00:00' (dtype=str): é 12 de maio, não 5 de dezembro."""
    l = linha("1", cad="2026-05-12 10:30:00", fat="2026-06-03 08:00:00")
    d = bruto([l])
    buf = io.BytesIO()
    d.to_excel(buf, index=False)
    lido = cockpit.ler_base(buf.getvalue(), "x.xlsx")
    assert lido.loc[0, "Cadastrada em"].startswith("2026-05-12")      # como o pandas lê o Excel
    base, *_ = cockpit.tratar(lido, regras, "x.xlsx")
    assert base.loc[0, "Cadastrada em"] == pd.Timestamp(2026, 5, 12, 10, 30)
    assert base.loc[0, "Faturado em"] == pd.Timestamp(2026, 6, 3, 8, 0)


def test_texto_com_barra_continua_dia_primeiro(regras):
    s = pd.Series(["12/05/2026 10:00:00", "03/06/2026 08:00:00", "05/07/2026", "2026-05-12T10:00:00", "", None, "lixo"], dtype="string")
    d = cockpit.parse_data_wms(s)
    assert d[0] == pd.Timestamp(2026, 5, 12, 10) and d[1] == pd.Timestamp(2026, 6, 3, 8)
    assert d[2] == pd.Timestamp(2026, 7, 5) and d[3] == pd.Timestamp(2026, 5, 12, 10)
    assert d[4:].isna().all()


def test_csv_e_xlsx_do_mesmo_pedido_dao_a_mesma_data(regras):
    ls = [linha("1", cad="03/05/2026 07:15:00")]
    buf = io.BytesIO()
    d = bruto(ls)
    d["Cadastrada em"] = pd.to_datetime(d["Cadastrada em"], format="%d/%m/%Y %H:%M:%S")
    d.to_excel(buf, index=False)
    b_x, *_ = cockpit.tratar(cockpit.ler_base(buf.getvalue(), "x.xlsx"), regras, "x.xlsx")
    b_c, *_ = cockpit.tratar(bruto(ls), regras, "x.csv")
    assert b_x.loc[0, "Cadastrada em"] == b_c.loc[0, "Cadastrada em"] == pd.Timestamp(2026, 5, 3, 7, 15)


@pytest.mark.parametrize("texto,esperado", [
    ("0,045", 0.045), ("1.234,567", 1234.567), ("1,234.567", 1234.567), ("12.5", 12.5),
    ("1.234", 1.234), ("1,234", 1.234), ("1.234.567", 1234567.0), ("1,234,567", 1234567.0),
    ("  1 234,5 ", 1234.5), ("0", 0.0), ("-2,5", -2.5)])
def test_parse_decimal_br_regra_documentada(texto, esperado):
    assert cockpit.parse_decimal_br(pd.Series([texto])).iloc[0] == pytest.approx(esperado)


def test_parse_decimal_br_vazio_e_ilegivel_viram_nan():
    r = cockpit.parse_decimal_br(pd.Series(["", None, "abc", "1,2,x"]))
    assert r.isna().all()


def test_pedido_vazio_nao_e_duplicado(regras):
    ls = [linha(""), linha(""), linha("7"), linha("7", status="EXPEDIDO")]
    d = bruto(ls)
    d.loc[1, "Pedido de Venda"] = None
    base, q, *_ = cockpit.tratar(d, regras, "x.csv")
    assert q["pedidos_duplicados_removidos"] == 1                  # só o "7" repetido
    assert len(base) == 3

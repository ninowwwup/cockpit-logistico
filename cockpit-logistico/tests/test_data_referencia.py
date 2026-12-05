"""Data de referência por canal: E-COMMERCE conta de 'Emitido em' (só data); LOJAS e GARANTIA de 'Cadastrada em'."""
import pandas as pd

from conftest import cockpit, csv_bytes, linha

ECOM, LOJA, GAR = "B124_B110 - MIDEA", "B124_B114 - MIDEA", "B124_B412 - MIDEA"
EXT = "Exportacao_1796434817321.csv"   # 2026-12-04 21:20 (Brasília)


def _l(pedido, classif, cad="29/11/2026 08:00:00", emi="", **kw):
    d = linha(pedido, classif=classif, cad=cad, **kw)
    d["Emitido em"] = emi
    return d


def _tratar(regras, linhas):
    bruto = cockpit.ler_base(csv_bytes(linhas), EXT)
    return cockpit.tratar(bruto, regras, EXT)


def test_ecommerce_usa_emitido_em_e_lojas_garantia_usam_cadastro(regras):
    base, q, *_ = _tratar(regras, [_l("1", ECOM, emi="01/12/2026"), _l("2", LOJA, emi="01/12/2026"),
                                    _l("3", GAR, emi="01/12/2026")])
    r = base.set_index("Pedido de Venda")[cockpit.COL_REF]
    assert r["1"] == pd.Timestamp("2026-12-01 00:00:00")        # sem hora: conta de 00:00 do dia
    assert r["2"] == pd.Timestamp("2026-11-29 08:00:00")
    assert r["3"] == pd.Timestamp("2026-11-29 08:00:00")
    assert q["data_referencia_fallback"] == {}


def test_emitido_vazio_cai_para_cadastro_e_e_contado_na_qualidade(regras):
    base, q, *_ = _tratar(regras, [_l("1", ECOM, emi=""), _l("2", ECOM, emi="01/12/2026"), _l("3", LOJA, emi="")])
    r = base.set_index("Pedido de Venda")[cockpit.COL_REF]
    assert r["1"] == pd.Timestamp("2026-11-29 08:00:00")
    assert q["data_referencia_fallback"] == {"E-COMMERCE": 1}     # loja sem 'Emitido em' não é fallback
    assert q["data_referencia_coluna"]["E-COMMERCE"] == "Emitido em"
    assert q["data_referencia_coluna"]["LOJAS"] == "Cadastrada em"


def test_dinamica_acompanhamento_geral_conta_pelo_dia_de_referencia(regras):
    base, q, ext, tr = _tratar(regras, [_l("1", ECOM, emi="01/12/2026"), _l("2", ECOM, emi="01/12/2026"),
                                         _l("3", ECOM, emi=""), _l("4", LOJA, emi="01/12/2026")])
    dash = cockpit.construir_dashboard(base, q, ext, regras, EXT, transferencias=tr)
    a = pd.DataFrame(dash["acompanhamento"]["rows"], columns=dash["acompanhamento"]["cols"])
    por_dia = a.groupby(["Canal", "data"])["pedidos"].sum().to_dict()
    assert por_dia[("E-COMMERCE", "2026-12-01")] == 2
    assert por_dia[("E-COMMERCE", "2026-11-29")] == 1             # o do fallback
    assert por_dia[("LOJAS", "2026-11-29")] == 1                  # loja ignora 'Emitido em'
    assert dash["meta"]["periodo_base"]["inicio_por_canal"]["E-COMMERCE"] == "2026-11-29T08:00:00"
    assert dash["qualidade"]["data_referencia_fallback"] == {"E-COMMERCE": 1}


def test_prazo_do_ecommerce_conta_das_zero_hora_do_dia_emitido(regras):
    # 48h de prazo: emitido em 03/12 -> limite 05/12 00:00; extração 04/12 21:20 = 45h20 -> em risco (>= 75%), no prazo
    base, q, ext, tr = _tratar(regras, [_l("1", ECOM, cad="03/12/2026 20:00:00", emi="03/12/2026"),
                                         _l("2", ECOM, cad="03/12/2026 20:00:00", emi="")])
    dash = cockpit.construir_dashboard(base, q, ext, regras, EXT, transferencias=tr)
    p = pd.DataFrame(dash["pedidos_abertos"]["rows"], columns=dash["pedidos_abertos"]["cols"]).set_index("Pedido de Venda")
    assert p.loc["1", "Limite prazo"] == "2026-12-05T00:00:00" and p.loc["1", "Situação prazo"] == "Em risco"
    assert p.loc["2", "Limite prazo"] == "2026-12-05T20:00:00" and p.loc["2", "Situação prazo"] == "No prazo"   # fallback: do cadastro


def test_comparar_com_base_antiga_sem_data_referencia_deriva_a_coluna(regras):
    ls = [_l("1", ECOM, emi="01/12/2026")]
    atual, q, ext, tr = _tratar(regras, ls)
    ant = atual.drop(columns=[cockpit.COL_REF])
    dash = cockpit.construir_dashboard(atual, q, ext, regras, EXT, anterior=ant,
                                       ext_anterior=ext - pd.Timedelta(hours=2).to_pytimedelta(), transferencias=tr)
    assert dash["comparativo"] is not None

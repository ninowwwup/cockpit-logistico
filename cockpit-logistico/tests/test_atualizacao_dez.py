import pandas as pd

from conftest import cockpit, csv_bytes, linha

EXT = "Exportacao_1796049121711.csv"


def _df(dash, chave, sub=None):
    d = dash[chave] if sub is None else dash[chave][sub]
    return pd.DataFrame(d["rows"], columns=d["cols"])


def test_b137_conta_como_lojas(regras):
    base, q, _, _ = cockpit.tratar(cockpit.ler_base(csv_bytes([linha("1", classif="B158_B137 - AVARIA EMBALAGEM")]), "x"),
                                   regras, EXT)
    assert list(base["Canal"]) == ["LOJAS"] and list(base["Depósito"]) == ["B137"]
    assert q["removido_outros_depositos"] == {}


def test_dinamica_por_status_wms(regras):
    ls = [linha("1", status="IMPORTADO"), linha("2", status="COM CORTE"), linha("3", status="COM CORTE"),
          linha("4", status="EXPEDIDO", fat="29/11/2026 10:00:00", exp="29/11/2026 12:00:00")]
    _, dash = cockpit.processar(csv_bytes(ls), EXT, regras)
    w = _df(dash, "acompanhamento_wms")
    assert {"data", "status", "status_wms", "pedidos"} <= set(w.columns)
    assert w.groupby("status_wms")["pedidos"].sum().to_dict() == {"IMPORTADO": 1, "COM CORTE": 2}  # sem expedido


def test_matriz_inclui_novos_e_saidos(regras):
    ant = cockpit.ler_tratada(_tratada(regras, [linha("a"), linha("sai", cad="29/11/2026 08:00:00")]))
    _, dash = cockpit.processar(csv_bytes([linha("a", status="AG. SEPARAÇÃO", onda="29/11/2026 20:00:00"), linha("novo")]),
                                EXT, regras, anterior=ant, ext_anterior=pd.Timestamp("2026-11-29 18:00").to_pydatetime())
    m = _df(dash, "comparativo", "matriz")
    pares = {(r["Status anterior"], r["status"]): r["pedidos"] for _, r in m.iterrows()}
    assert pares[("1. Importado / Gerar Onda", "2. Separação Iniciada")] == 1
    assert pares[(cockpit.NOVO_NA_BASE, "1. Importado / Gerar Onda")] == 1
    assert pares[("1. Importado / Gerar Onda", cockpit.FORA_DA_BASE)] == 1


def test_cubo_transportadora_por_centro(regras):
    ls = [linha("1", transp="VENKON", status="FATURADO", fat="29/11/2026 10:00:00"),
          linha("2", transp="VENKON", classif="B158_B114 - LOJAS PA RAC", status="IMPORTADO"),
          linha("3", transp="VENKON", status="EXPEDIDO", fat="29/11/2026 10:00:00", exp="29/11/2026 12:00:00")]
    _, dash = cockpit.processar(csv_bytes(ls), EXT, regras)
    t = _df(dash, "transp_mix")
    lin = t.set_index(["Transportadora", "Canal"])
    assert lin.loc[("VENKON", "E-COMMERCE"), "pedidos"] == 2
    assert lin.loc[("VENKON", "E-COMMERCE"), "abertos"] == 1
    assert lin.loc[("VENKON", "LOJAS"), "abertos"] == 1


def _tratada(regras, linhas):
    import io
    b = cockpit.base_para_publicar(cockpit.tratar(cockpit.ler_base(csv_bytes(linhas), "x"), regras, "x.csv")[0], regras)
    buf = io.BytesIO()
    b.to_csv(buf, index=False, sep=";", encoding="utf-8-sig", date_format="%d/%m/%Y %H:%M:%S", compression="gzip")
    return buf.getvalue()


def test_tempo_ate_faturar_por_etapa(regras):
    ls = [linha(str(i), status="FATURADO", cad="29/11/2026 08:00:00", onda="29/11/2026 10:00:00",
                sep="29/11/2026 11:00:00", conf="29/11/2026 12:00:00", fat=f"29/11/2026 {13 + i}:00:00") for i in range(4)]
    _, dash = cockpit.processar(csv_bytes(ls), EXT, regras)
    t = _df(dash, "ate_faturar").set_index(["Canal", "etapa"])
    assert t.loc[("E-COMMERCE", "1"), "n"] == 4
    assert t.loc[("E-COMMERCE", "1"), "p50"] == 6.5      # cadastro 08h → fat 13..16h
    assert t.loc[("E-COMMERCE", "4"), "p75"] == 3.25     # conferido 12h → 1,2,3,4h

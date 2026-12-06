"""Novas visões: prazo de coleta por transportadora, tempo de integração SAP → WMS, entrada × separação por hora
e transferências planejado × realizado (VL06O). Dados 100% sintéticos."""
import json

import pandas as pd
import pytest

from conftest import RAIZ, bruto, cockpit, linha  # noqa: F401
from test_sap import _transf, sap_de, vl, wms, zl

ECOM, LOJAS = "B124_B110 - MIDEA", "B158_B114 - LOJAS PA RAC"
NOME = "Exportacao_1796049121711.csv"   # extração 30/11/2026 11:32 (segunda-feira)
CAD = "27/11/2026 08:00:00"


def _dash(regras, linhas, nome=NOME):
    base, q, ext, transf = cockpit.tratar(bruto(linhas), regras, nome)
    return cockpit.construir_dashboard(base, q, ext, regras, nome, transferencias=transf)


# ----------------------------------------------------------------------------- A) prazo de coleta
def _linhas_coleta():
    return [
        linha("1", status="EXPEDIDO", cad=CAD, fat="29/11/2026 10:00:00", exp="29/11/2026 12:00:00"),           # 2 h
        linha("2", status="EXPEDIDO", cad=CAD, fat="28/11/2026 10:00:00", exp="29/11/2026 10:00:00"),           # 24 h
        linha("3", status="FATURADO", cad=CAD, fat="29/11/2026 08:00:00"),                                      # espera 27,5 h
        linha("4", classif=LOJAS, transp="RODONAVES", status="FATURADO", cad=CAD, fat="30/11/2026 10:00:00"),   # espera 1,5 h
        linha("5", classif=LOJAS, transp="RODONAVES", status="EXPEDIDO", cad=CAD,
              fat="29/11/2026 12:00:00", exp="29/11/2026 11:00:00"),                                            # inconsistente
        linha("6", transp="O PROPRIO", dest="SPRINGER CARRIER LTDA", status="EXPEDIDO", cad=CAD,
              fat="29/11/2026 10:00:00", exp="29/11/2026 11:00:00"),                                            # transferência
        linha("7", status="CANCELADO", cad=CAD, fat="29/11/2026 08:00:00"),                                     # cancelado
    ]


def test_coleta_mediana_p90_e_espera_por_transportadora(regras):
    c = _dash(regras, _linhas_coleta())["coleta"]
    assert c["alvo_horas"] == regras["coleta_alvo_horas"] == 24
    assert c["cols"] == ["Canal", "Centro", "Depósito", "Transportadora", "min", "pedidos"]
    assert "O PROPRIO" not in c["dims"]["Transportadora"]           # transferências ficam na aba delas
    assert c["inconsistentes"] == 1                                   # expedido antes de faturado
    r = {o["transportadora"]: o for o in cockpit.resumir_coleta(c)}
    b = r["BRASPRESS TRANSPORTES URGENTES LTDA"]
    assert (b["expedidos"], b["mediana_h"], b["p90_h"]) == (2, 13.0, 21.8)
    assert (b["aguardando"], b["idade_max_h"], b["acima_alvo"]) == (1, 27.5, 1)   # cancelado não conta como aguardando
    rod = r["RODONAVES"]
    assert (rod["expedidos"], rod["mediana_h"], rod["aguardando"], rod["idade_mediana_h"], rod["acima_alvo"]) == (0, None, 1, 1.5, 0)


def test_coleta_ordena_pior_primeiro_e_respeita_o_canal(regras):
    c = _dash(regras, _linhas_coleta())["coleta"]
    assert [o["transportadora"] for o in cockpit.resumir_coleta(c)] == ["BRASPRESS TRANSPORTES URGENTES LTDA", "RODONAVES"]
    so_lojas = cockpit.resumir_coleta(c, canais=["LOJAS"])
    assert [o["transportadora"] for o in so_lojas] == ["RODONAVES"]
    assert cockpit.resumir_coleta(c, centros=["B999"]) == []


def test_coleta_alvo_configuravel(regras):
    c = _dash({**regras, "coleta_alvo_horas": 1}, _linhas_coleta())["coleta"]
    r = {o["transportadora"]: o["acima_alvo"] for o in cockpit.resumir_coleta(c)}
    assert r == {"BRASPRESS TRANSPORTES URGENTES LTDA": 1, "RODONAVES": 1}


def test_coleta_linhas_iguais_sao_somadas(regras):
    ls = [linha(str(i), status="EXPEDIDO", cad=CAD, fat="29/11/2026 10:00:00", exp="29/11/2026 12:01:00") for i in range(3)]
    c = _dash(regras, ls)["coleta"]
    assert c["expedidos"] == [[0, 0, 0, 0, 120, 3]]                  # 121 min arredondado a 5 min, 3 pedidos


# ----------------------------------------------------------------------------- C) entrada × separação por hora
def test_heatmap_media_por_dia_da_semana_e_hora(regras):
    ls = [
        linha("A", cad="27/11/2026 08:00:00"),                                          # dia incompleto (1º da base)
        linha("B", cad="28/11/2026 09:15:00", sep="28/11/2026 10:00:00"),               # sábado
        linha("C", classif=LOJAS, cad="29/11/2026 09:40:00"),                           # domingo
        linha("D", cad="30/11/2026 08:00:00"),                                          # dia da extração (parcial)
    ]
    es = _dash(regras, ls)["entrada_separacao"]
    assert (es["inicio"], es["fim"]) == ("2026-11-28", "2026-11-29")
    assert es["dias_por_semana"] == [0, 0, 0, 0, 0, 1, 1]
    assert es["coluna_entrada"] == "Cadastrada em"
    m = cockpit.media_entrada_separacao(es)
    assert m["entrada"][5][9] == 1 and m["entrada"][6][9] == 1 and sum(map(sum, m["entrada"])) == 2
    assert m["separacao"][5][10] == 1 and m["saldo"][5][10] == -1 and m["saldo"][5][9] == 1
    lojas = cockpit.media_entrada_separacao(es, canais=["LOJAS"])
    assert sum(map(sum, lojas["entrada"])) == 1 and lojas["entrada"][6][9] == 1


def test_heatmap_usa_as_ultimas_4_semanas_e_divide_pelos_dias(regras):
    ls = [linha("0", cad="01/10/2026 08:00:00"),
          linha("1", cad="09/11/2026 10:05:00"), linha("2", cad="16/11/2026 10:30:00"),   # duas segundas, 10h
          linha("3", cad="26/10/2026 10:30:00")]                                         # fora da janela
    es = _dash(regras, ls)["entrada_separacao"]
    assert es["semanas"] == 4 and es["dias_por_semana"] == [4] * 7
    assert (es["inicio"], es["fim"]) == ("2026-11-02", "2026-11-29")
    m = cockpit.media_entrada_separacao(es)
    assert m["entrada"][0][10] == 0.5 and sum(map(sum, m["entrada"])) == 0.5


# ----------------------------------------------------------------------------- B) integração SAP → WMS
def _integ(regras):
    ls = [linha("0081000001", cad="01/12/2026 12:30:00"), linha("81000002", cad="01/12/2026 14:00:00"),
          linha("81000003", cad="01/12/2026 10:00:00"), linha("81000005", classif=LOJAS, cad="01/12/2026 11:00:00"),
          _transf(pedido="81000006", cad="01/12/2026 13:00:00")]
    zs = [zl("81000001", hora="10:30:00"), zl("81000002", hora="08:00:00"), zl("81000003", hora="15:00:00"),
          zl("81000004"), zl("81000005", canal="40", centro="B158", hora="10:00:00"),
          zl("81000006", canal="40", centro="B158", hora="12:00:00")]
    return ls, zs


def test_integracao_sap_wms_por_canal_e_centro(regras):
    ls, zs = _integ(regras)
    sap = sap_de(regras, zs, None, w=wms(regras, ls))
    it = sap["zsd042"]["integracao"]
    assert it["alvo_horas"] == regras["sap"]["integracao_alvo_horas"] == 4
    assert it["inconsistentes"] == 1 and sap["qualidade"]["integracao"]["inconsistentes"] == 1
    g = {(x["Canal"], x["Centro"]): x for x in it["grupos"]}
    tot = g[("TODOS", "TODOS")]
    assert (tot["remessas"], tot["mediana_h"], tot["acima_alvo"], tot["pct_acima"]) == (4, 1.5, 1, 0.25)
    ec = g[("E-COMMERCE", "TODOS")]
    assert (ec["remessas"], ec["mediana_h"], ec["p90_h"], ec["pct_acima"]) == (2, 4.0, 5.6, 0.5)
    assert g[("LOJAS", "B158")]["remessas"] == 2 and g[("LOJAS", "B158")]["mediana_h"] == 1.0   # transferência entra
    assert ("E-COMMERCE", "B125") in g
    assert it["janela"]["inicio"].startswith("2026-12-01")


def test_integracao_pela_base_tratada_publicada(regras):
    """Mesmo caminho do pipeline e do navegador: dashboard + base tratada gravada em CSV e lida de volta."""
    ls, zs = _integ(regras)
    base, dash = cockpit.processar(bruto(ls).to_csv(index=False).encode("utf-8"), "Exportacao_1796434817321.csv", regras)
    csv = cockpit.base_para_publicar(base, regras).to_csv(index=False, sep=";", date_format="%d/%m/%Y %H:%M:%S").encode("utf-8-sig")
    w = cockpit.wms_para_sap(json.loads(json.dumps(dash, default=str)), cockpit.ler_tratada(csv))
    it = sap_de(regras, zs, None, w=w)["zsd042"]["integracao"]
    assert {(x["Canal"], x["Centro"]): x["remessas"] for x in it["grupos"]}[("TODOS", "TODOS")] == 4


def test_integracao_sem_wms_ou_sem_zsd042(regras):
    assert sap_de(regras, [zl("1")], None, w=None)["zsd042"]["integracao"] is None
    sap = sap_de(regras, None, [vl("9001")], w=None)
    assert sap["zsd042"] is None and "integracao" not in sap["qualidade"]


# ----------------------------------------------------------------------------- D) transferências planejado × realizado
def test_plano_vl06o_atrasadas_e_aderencia(regras):
    # extração da VL06O (nome do arquivo): 05/12/2026 16:46
    vs = [vl("9001", "C", centro="B101", data_sm="2026-12-04"), vl("9002", "A", centro="B101", data_sm="2026-12-04"),
          vl("9003", "A", centro="B101", data_sm="2026-12-05"), vl("9004", "C", centro="B102", data_sm="2026-12-08"),
          vl("8000000001", "C", centro="B101", data_sm="2026-12-05")]
    sap = sap_de(regras, None, vs, w=wms(regras, [_transf(pedido="8000000001"), linha("1")]))
    p = sap["vl06o_plano"]
    assert p["hoje"] == "2026-12-05" and p["transferencias_wms"] == 1
    assert p["cubo"]["cols"] == ["data", "Centro", "status", "transf", "remessas"]
    assert all(isinstance(r[3], bool) for r in p["cubo"]["rows"])
    r = cockpit.resumir_plano_vl06o(p)
    assert r["B101"] == {"concluidas": 2, "abertas": 2, "atrasadas": 1, "ate_hoje": 4, "concluidas_ate_hoje": 2, "aderencia": 0.5}
    assert r["B102"]["aderencia"] is None and r["B102"]["concluidas"] == 1
    t = cockpit.resumir_plano_vl06o(p, so_transferencias=True)
    assert list(t) == ["B101"] and t["B101"]["concluidas"] == 1 and t["B101"]["aderencia"] == 1.0


def test_plano_vl06o_ausente_sem_vl06o(regras):
    assert sap_de(regras, [zl("1")], None, w=None)["vl06o_plano"] is None


# ----------------------------------------------------------------------------- privacidade das novas visões
def test_novas_visoes_so_levam_agregados(regras):
    ls = _linhas_coleta()
    dash = _dash(regras, ls)
    txt = json.dumps({k: dash[k] for k in ("coleta", "entrada_separacao")}, ensure_ascii=False, default=str)
    assert "CLIENTE TESTE" not in txt and "SPRINGER" not in txt and "Pedido de Venda" not in txt
    ls2, zs = _integ(regras)
    sap = sap_de(regras, zs, [vl("81000001")], w=wms(regras, ls2))
    txt = json.dumps([sap["zsd042"]["integracao"], sap["vl06o_plano"]], ensure_ascii=False, default=str)
    assert "81000001" not in txt and "Remessa" not in txt and "CLIENTE" not in txt

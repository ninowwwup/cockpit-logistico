"""Canal do pedido do WMS pelo centro (centros_por_canal), com o depósito só como reserva. Dados fictícios."""

from conftest import cockpit, csv_bytes, linha
from test_sap import sap_de, tab, vl, wms, zl

EXT = "Exportacao_1796049121711.csv"


def _tratar(regras, classifs):
    ls = [linha(str(8100000000 + i), classif=c) for i, c in enumerate(classifs)]
    base, q, _, _ = cockpit.tratar(cockpit.ler_base(csv_bytes(ls), "x"), regras, EXT)
    return base, q


def test_b137_segue_o_canal_do_centro(regras):
    base, q = _tratar(regras, ["B124_B137 - REJEIT. PROD.CAC", "B123_B137 - REJEIT. PROD.CAC",
                               "B158_B137 - AVARIA EMBALAGEM", "B179_B137 - REJEIT"])
    assert list(base["Canal"]) == ["E-COMMERCE", "E-COMMERCE", "LOJAS", "GARANTIA"]
    assert list(base["Depósito"]) == ["B137"] * 4          # o depósito continua como dimensão
    assert q["canal_origem"] == {"deposito_fixo": 0, "centro": 4, "deposito": 0}
    assert q["removido_outros_depositos"] == {}
    assert q["canal_deposito_sem_canal_proprio"] == {"B124_B137": 1, "B123_B137": 1, "B158_B137": 1, "B179_B137": 1}


def test_centro_nao_mapeado_cai_para_o_deposito(regras):
    base, q = _tratar(regras, ["B777_B110 - X", "B777_B114 - X", "B777_B412 - X"])
    assert list(base["Canal"]) == ["E-COMMERCE", "LOJAS", "GARANTIA"]
    assert q["canal_origem"] == {"deposito_fixo": 0, "centro": 0, "deposito": 3}


def test_centro_nao_mapeado_com_b137_fica_fora_do_escopo(regras):
    base, q = _tratar(regras, ["B777_B137 - X", "B777_B137 - Y", "B124_B110 - MIDEA"])
    assert list(base["Canal"]) == ["E-COMMERCE"]
    assert q["removido_outros_depositos"] == {"B777_B137": 2}       # por Centro_Depósito
    assert len(q["pedidos_fora_do_escopo"]) == 2


def test_divergencia_entre_centro_e_deposito_e_contada(regras):
    base, q = _tratar(regras, ["B158_B149 - X", "B124_B114 - X", "B124_B110 - MIDEA", "B158_B114 - LOJAS"])
    assert list(base["Canal"]) == ["LOJAS", "E-COMMERCE", "E-COMMERCE", "LOJAS"]
    assert q["canal_por_deposito_divergente"] == {"B158_B149": 1, "B124_B114": 1}


def test_dashboard_publica_os_centros_por_canal(regras):
    _, dash = cockpit.processar(csv_bytes([linha("1")]), EXT, regras)
    assert dash["regras"]["centros_por_canal"]["E-COMMERCE"] == ["B123", "B124"]
    assert "B137" not in dash["regras"]["canais"]["LOJAS"]


def test_sap_aponta_divergencia_de_canal_wms_x_sap(regras):
    w = wms(regras, [linha("8000000001", classif="B124_B137 - REJEIT"),        # WMS E-COMMERCE
                     linha("8000000002", classif="B158_B114 - LOJAS"),         # WMS LOJAS
                     linha("8000000003", classif="B158_B114 - LOJAS")])        # WMS LOJAS
    sap = sap_de(regras, [zl("8000000001", canal="24"), zl("8000000002", canal="24", centro="B158", dep="B114"),
                          zl("8000000003", canal="40"), zl("8000000009", canal="40")], w=w)
    d = sap["qualidade"]["divergencia_canal"]
    assert d["remessas_comparadas"] == 3 and d["total"] == 1
    assert d["por_par"] == {"LOJAS → E-COMMERCE": 1}
    ex = tab(d["exemplos"])
    assert list(ex.columns) == ["Remessa", "Centro WMS", "Depósito WMS", "Canal WMS", "Canal SAP"]
    assert ex.iloc[0].tolist() == ["8000000002", "B158", "B114", "LOJAS", "E-COMMERCE"]
    # o canal do SAP continua sendo o das visões do SAP
    r = tab(sap["zsd042"]["resumo"])
    assert r.loc[r["Canal"] == "E-COMMERCE", "remessas"].sum() == 2


def test_vl06o_confere_centro_com_o_wms(regras):
    w = wms(regras, [linha("8000000001", classif="B124_B110 - MIDEA"), linha("8000000002", classif="B158_B114 - LOJAS")])
    sap = sap_de(regras, None, [vl("8000000001", centro="B124"), vl("8000000002", centro="B101"), vl("8000000007")], w=w)
    c = sap["qualidade"]["vl06o_wms"]
    assert (c["cruzado"], c["remessas_vl06o"], c["cruzadas"], c["sem_wms"]) == (True, 3, 2, 1)
    assert (c["centro_igual"], c["centro_diferente"]) == (1, 1)
    assert c["pares_centro_diferente"] == {"B158 → B101": 1}


def test_sem_base_wms_nao_ha_cruzamento(regras):
    sap = sap_de(regras, [zl("1")], [vl("1")])
    assert "divergencia_canal" not in sap["qualidade"]
    assert sap["qualidade"]["vl06o_wms"] == {"cruzado": False, "motivo": "sem base WMS", "remessas_vl06o": 1}


def test_blue_service_b416_e_garantia_em_qualquer_centro(regras):
    base, q = _tratar(regras, ["B158_B416 - BLUE SERVICE", "B159_B416 - BLUE SERVICE", "B158_B114 - LOJAS PA RAC"])
    assert list(base["Canal"]) == ["GARANTIA", "GARANTIA", "LOJAS"]
    assert q["canal_origem"]["deposito_fixo"] == 2 and q["canal_origem"]["centro"] == 1


def test_canal_22_do_sap_vem_do_centro_e_b125_equivale_a_b124(regras):
    w = wms(regras, [linha("8000000001", classif="B124_B137 - REJEIT")])
    sap = sap_de(regras, [zl("8000000001", canal="22", centro="B125", dep="B137"),
                          zl("8000000002", canal="22", centro="B158", dep="B137"),
                          zl("8000000003", canal="22", centro="B999", dep="B137")],
                 [vl("8000000001", centro="B125")], w=w)
    z = tab(sap["zsd042"]["remessas"]).set_index("Remessa") if sap["zsd042"]["remessas"] else None
    d = sap["qualidade"]["divergencia_canal"]
    assert d["total"] == 0 and d["remessas_comparadas"] == 1           # 22 + centro B125 (= B124) → E-COMMERCE
    assert sap["qualidade"]["zsd042"]["canal_pelo_centro"] == {"22": 3}
    r = tab(sap["zsd042"]["resumo"])
    assert set(r["Canal"]) >= {"E-COMMERCE", "LOJAS"}
    assert "Canal 22" in set(r["Canal"])                               # centro desconhecido: fica sem canal mapeado
    c = sap["qualidade"]["vl06o_wms"]
    assert (c["centro_igual"], c["centro_equivalente"], c["centro_diferente"]) == (1, 1, 0)
    if z is not None and "8000000002" in z.index:
        assert z.loc["8000000002", "Centro WMS"] == "B158"               # fora do WMS: centro pelo SAP

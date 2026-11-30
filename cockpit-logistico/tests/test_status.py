from conftest import bruto, cockpit, linha


def test_status_novos_do_wms_vao_para_etapa_1(regras):
    df = bruto([
        linha("1", status="AG. FORMAÇÃO DE ROMANEIO/ONDA"),
        linha("2", status="GERADA COM CORTE"),
    ])
    base, q, _ = cockpit.tratar(df, regras, "Exportacao_1796049121711.csv")[:3]
    assert set(base["Status Cockpit"]) == {"1. Importado / Gerar Onda"}
    assert q["status_nao_mapeados"] == {}

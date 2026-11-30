import pandas as pd
import pytest

from conftest import bruto, cockpit, csv_bytes, linha

REF = pd.Timestamp("2026-11-30 12:00:00")
ECOM, LOJAS, GAR = "B124_B110 - MIDEA", "B158_B114 - LOJAS PA RAC", "B180_B412 - GARANTIA PEÇAS"


def _sit(regras, **kw):
    base = cockpit.tratar(bruto([linha("1", **kw)]), regras, "x.csv")[0]
    return cockpit.classificar_prazo(base, regras, REF).iloc[0]


def test_regras_tem_prazos_do_francisco(regras):
    assert regras["prazos_faturamento_horas"] == {"E-COMMERCE": 48, "LOJAS": 24, "GARANTIA": 24}
    assert regras["prazo_risco_pct"] == 0.75


@pytest.mark.parametrize("classif,horas,esperado", [
    (ECOM, 30, "No prazo"),        # 30h < 36h (75% de 48h)
    (ECOM, 40, "Em risco"),        # entre 36h e 48h
    (ECOM, 49, "Atrasado"),
    (LOJAS, 10, "No prazo"),
    (LOJAS, 20, "Em risco"),       # 20h > 18h (75% de 24h)
    (GAR, 25, "Atrasado"),
])
def test_situacao_do_pedido_aberto(regras, classif, horas, esperado):
    cad = (REF - pd.Timedelta(hours=horas)).strftime("%d/%m/%Y %H:%M:%S")
    r = _sit(regras, classif=classif, status="AG. SEPARAÇÃO", cad=cad)
    assert r["Situação prazo"] == esperado


def test_limite_do_prazo_e_cadastro_mais_prazo(regras):
    r = _sit(regras, classif=LOJAS, cad="29/11/2026 08:00:00")
    assert r["Prazo (h)"] == 24
    assert r["Limite prazo"] == pd.Timestamp("2026-11-30 08:00:00")


def test_faturado_dentro_e_fora_do_prazo(regras):
    dentro = _sit(regras, classif=ECOM, status="FATURADO", cad="28/11/2026 08:00:00", fat="30/11/2026 07:00:00")
    fora = _sit(regras, classif=LOJAS, status="EXPEDIDO", cad="28/11/2026 08:00:00",
                fat="29/11/2026 09:00:00", exp="29/11/2026 20:00:00")
    assert dentro["Situação prazo"] == "Faturado no prazo"     # 47h ≤ 48h
    assert fora["Situação prazo"] == "Faturado fora do prazo"  # 25h > 24h


def test_faturado_sem_data_e_cancelado(regras):
    sem = _sit(regras, status="AGUARDANDO COLETA", fat="")
    canc = _sit(regras, status="CANCELADO")
    assert sem["Situação prazo"] == "Sem data de faturamento"
    assert pd.isna(canc["Situação prazo"])


def test_cubo_sla_conta_faturados_no_prazo_por_dia(regras):
    df = bruto([
        linha("1", classif=ECOM, status="FATURADO", cad="28/11/2026 08:00:00", fat="29/11/2026 10:00:00"),
        linha("2", classif=ECOM, status="EXPEDIDO", cad="26/11/2026 08:00:00", fat="29/11/2026 11:00:00",
              exp="29/11/2026 20:00:00"),
        linha("3", classif=LOJAS, status="FATURADO", cad="29/11/2026 08:00:00", fat="29/11/2026 09:00:00"),
        linha("4", classif=ECOM, status="IMPORTADO", cad="01/11/2026 08:00:00"),  # janela começa em 01/11
    ])
    base, q, ext, *_ = cockpit.tratar(df, regras, "Exportacao_1796049121711.csv")
    dash = cockpit.construir_dashboard(base, q, ext, regras, "x")
    sla = pd.DataFrame(dash["sla"]["rows"], columns=dash["sla"]["cols"])
    ecom = sla[sla.Canal == "E-COMMERCE"].iloc[0]
    assert (ecom["data"], ecom["faturados"], ecom["no_prazo"]) == ("2026-11-29", 2, 1)
    assert sla[sla.Canal == "LOJAS"].iloc[0]["no_prazo"] == 1


def test_pedidos_abertos_levam_situacao_e_limite(regras):
    df = bruto([linha("1", classif=ECOM, status="AG. SEPARAÇÃO", cad="30/11/2026 08:00:00")])
    base, q, ext, *_ = cockpit.tratar(df, regras, "Exportacao_1796049121711.csv")
    dash = cockpit.construir_dashboard(base, q, ext, regras, "x")
    cols = dash["pedidos_abertos"]["cols"]
    assert "Situação prazo" in cols and "Limite prazo" in cols


def test_risco_comeca_exatamente_em_75_por_cento(regras):
    cad = (REF - pd.Timedelta(hours=36)).strftime("%d/%m/%Y %H:%M:%S")
    assert _sit(regras, classif=ECOM, status="AG. SEPARAÇÃO", cad=cad)["Situação prazo"] == "Em risco"


def test_pedido_sem_data_de_cadastro_nao_tem_situacao(regras):
    r = _sit(regras, classif=ECOM, status="AG. SEPARAÇÃO", cad="")
    assert pd.isna(r["Situação prazo"])


def test_sla_ignora_dias_do_inicio_da_janela(regras):
    """Faturados no começo da exportação perdem os pedidos cadastrados antes dela: dias incompletos ficam de fora."""
    ls = [linha(str(i), status="FATURADO", cad=f"{d:02d}/11/2026 08:00:00", fat=f"{d:02d}/11/2026 10:00:00")
          for i, d in enumerate(range(20, 31))]
    _, dash = cockpit.processar(csv_bytes(ls), "Exportacao_1796049121711.csv", regras)
    dias = {r[dash["sla"]["cols"].index("data")] for r in dash["sla"]["rows"]}
    cobertura = regras["sla_dias_cobertura"]
    assert min(dias) == f"2026-11-{20 + cobertura:02d}"
    assert dash["meta"]["sla_inicio"] == f"2026-11-{20 + cobertura:02d}"

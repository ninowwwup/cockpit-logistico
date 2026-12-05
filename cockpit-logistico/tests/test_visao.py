"""Visão gerencial: etapa × canal × centro × prazo e lead time recalculável por Status WMS."""
import pandas as pd
import pytest

from conftest import bruto, cockpit, csv_bytes, linha

ECOM, LOJAS = "B124_B110 - MIDEA", "B158_B114 - LOJAS PA RAC"
NOME = "Exportacao_1796049121711.csv"   # extração 30/11/2026 12:00 (hora do nome)


def _dash(regras, linhas):
    base, q, ext, *_ = cockpit.tratar(bruto(linhas), regras, NOME)
    return base, cockpit.construir_dashboard(base, q, ext, regras, NOME)


def _linhas():
    return [
        linha("1", classif=ECOM, status="IMPORTADO", cad="28/11/2026 08:00:00"),                       # atrasado
        linha("2", classif=ECOM, status="IMPORTADO", cad="30/11/2026 08:00:00"),                       # no prazo
        linha("3", classif=LOJAS, status="AG. SEPARAÇÃO", cad="30/11/2026 02:00:00", onda="30/11/2026 03:00:00"),
        linha("4", classif=LOJAS, status="FATURADO", cad="29/11/2026 08:00:00", onda="29/11/2026 09:00:00",
              sep="29/11/2026 11:00:00", conf="29/11/2026 12:00:00", fat="29/11/2026 14:00:00"),
        linha("5", classif=ECOM, status="EXPEDIDO", cad="28/11/2026 08:00:00", onda="28/11/2026 10:00:00",
              sep="28/11/2026 14:00:00", conf="28/11/2026 15:00:00", fat="28/11/2026 18:00:00", exp="29/11/2026 08:00:00"),
        linha("6", classif=ECOM, status="CANCELADO", cad="28/11/2026 08:00:00"),
    ]


def test_etapa_prazo_agrega_etapa_canal_centro_e_situacao(regras):
    base, dash = _dash(regras, _linhas())
    t = pd.DataFrame(dash["etapa_prazo"]["rows"], columns=dash["etapa_prazo"]["cols"])
    assert {"Canal", "Centro", "Depósito", "status", "situacao", "pedidos"} <= set(t.columns)
    assert t["pedidos"].sum() == 4   # etapas 1–5; expedido e cancelado ficam de fora
    e1 = t[(t.Canal == "E-COMMERCE") & (t.status.str.startswith("1."))].set_index("situacao")["pedidos"]
    assert e1["Atrasado"] == 1 and e1["No prazo"] == 1
    assert t[t.status.str.startswith("5.")]["situacao"].iloc[0] == "Faturado no prazo"


def test_etapa_prazo_bate_com_a_lista_de_pedidos(regras):
    base, dash = _dash(regras, _linhas())
    t = pd.DataFrame(dash["etapa_prazo"]["rows"], columns=dash["etapa_prazo"]["cols"])
    p = pd.DataFrame(dash["pedidos_abertos"]["rows"], columns=dash["pedidos_abertos"]["cols"])
    a = t.groupby(["Canal", "Centro", "status", "situacao"])["pedidos"].sum()
    b = p.groupby(["Canal", "Centro", "Status Cockpit", "Situação prazo"]).size()
    assert a.to_dict() == b.to_dict()


def test_leadtime_status_so_tem_abertos_e_expedidos_recentes(regras):
    base, dash = _dash(regras, _linhas())
    lt = dash["leadtime_status"]
    # pedidos 3, 4 e 5: o cancelado sai e os dois IMPORTADOS não têm nenhum passo medido
    assert len(lt["rows"]) == 3
    assert lt["etapas"][-1].startswith("Total")
    assert set(lt["dims"]["Status WMS"]) == {"AG. SEPARAÇÃO", "FATURADO", "EXPEDIDO"}
    assert len(lt["dims"]["etapa_status_wms"]) == len(lt["dims"]["Status WMS"])


def test_leadtime_recalcula_por_status_wms(regras):
    base, dash = _dash(regras, _linhas())
    lt = dash["leadtime_status"]
    por = {r["etapa"]: r for r in cockpit.recalcular_leadtime(lt, status_wms=["EXPEDIDO"])}
    assert por["Referência → Onda"]["n"] == 1 and por["Referência → Onda"]["mediana"] == 2.0
    assert por["Faturado → Expedido"]["mediana"] == 14.0
    assert por["Total (Referência → Expedido)"]["mediana"] == 24.0
    fat = {r["etapa"]: r for r in cockpit.recalcular_leadtime(lt, status_wms=["FATURADO"])}
    assert fat["Conferido → Faturado"]["mediana"] == 2.0
    assert fat["Faturado → Expedido"]["n"] == 0 and fat["Faturado → Expedido"]["p90"] is None


def test_leadtime_recalcula_combinando_status_canal_e_centro(regras):
    base, dash = _dash(regras, _linhas())
    lt = dash["leadtime_status"]
    ambos = {r["etapa"]: r for r in cockpit.recalcular_leadtime(lt, status_wms=["EXPEDIDO", "FATURADO"])}
    assert ambos["Referência → Onda"]["n"] == 2
    so_lojas = {r["etapa"]: r for r in cockpit.recalcular_leadtime(lt, status_wms=["EXPEDIDO", "FATURADO"], canais=["LOJAS"])}
    assert so_lojas["Referência → Onda"]["n"] == 1 and so_lojas["Referência → Onda"]["mediana"] == 1.0
    vazio = cockpit.recalcular_leadtime(lt, centros=["B999"])
    assert all(r["n"] == 0 for r in vazio)


def test_leadtime_recalculado_sem_filtro_bate_com_a_tabela_publicada(regras):
    """Sem filtros, o recalculo reproduz a tabela 'leadtime' de expedidos (mesma conta, mesmo universo)."""
    base, dash = _dash(regras, _linhas())
    todos = {r["etapa"]: r for r in cockpit.recalcular_leadtime(dash["leadtime_status"], status_wms=["EXPEDIDO"])}
    pub = {r["etapa"]: r for r in dash["leadtime"] if r["chave"] == "TODOS"}
    for nome, r in pub.items():
        assert todos[nome]["n"] == r["n"]
        assert todos[nome]["mediana"] == pytest.approx(r["mediana"], abs=0.02)   # minutos inteiros vs horas com 2 casas
        assert todos[nome]["p90"] == pytest.approx(r["p90"], abs=0.02)


def test_leadtime_ignora_duracoes_negativas(regras):
    ls = [linha("1", status="EXPEDIDO", cad="28/11/2026 08:00:00", onda="28/11/2026 07:00:00",
                sep="28/11/2026 12:00:00", fat="28/11/2026 14:00:00", exp="29/11/2026 08:00:00")]
    base, dash = _dash(regras, ls)
    por = {r["etapa"]: r for r in cockpit.recalcular_leadtime(dash["leadtime_status"])}
    assert por["Referência → Onda"]["n"] == 0
    assert por["Onda → Separado"]["n"] == 1 and por["Onda → Separado"]["mediana"] == 5.0

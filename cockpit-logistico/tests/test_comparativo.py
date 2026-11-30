import io

import pandas as pd

from conftest import bruto, cockpit, csv_bytes, linha

EXT_ANT = pd.Timestamp("2026-11-29 18:00:00")
EXT_ATU = pd.Timestamp("2026-11-30 12:00:00")


def _base(regras, linhas):
    return cockpit.tratar(bruto(linhas), regras, "x.csv")[0]


def _tratada_bytes(regras, linhas):
    """Simula a tratada.csv.gz publicada (sem Destinatário, datas dd/mm/aaaa)."""
    b = cockpit.base_para_publicar(_base(regras, linhas), regras)
    buf = io.BytesIO()
    b.to_csv(buf, index=False, sep=";", encoding="utf-8-sig", date_format="%d/%m/%Y %H:%M:%S", compression="gzip")
    return buf.getvalue()


def _mudancas(regras, ant, atu, ref=EXT_ATU):
    anterior = cockpit.ler_tratada(_tratada_bytes(regras, ant))
    atual = cockpit.classificar_prazo(_base(regras, atu), regras, ref)
    m = cockpit.comparar_bases(atual, anterior, regras)
    return dict(zip(m["Pedido de Venda"], m["Mudança"])), m


def test_ler_tratada_devolve_datas_e_texto(regras):
    df = cockpit.ler_tratada(_tratada_bytes(regras, [linha("10", cad="28/11/2026 09:30:00")]))
    assert df.loc[0, "Pedido de Venda"] == "10"
    assert df.loc[0, "Cadastrada em"] == pd.Timestamp("2026-11-28 09:30:00")
    assert pd.api.types.is_datetime64_any_dtype(df["Faturado em"])


def test_cada_classe_de_mudanca(regras):
    cad = "29/11/2026 08:00:00"
    velho = "20/11/2026 08:00:00"
    ant = [
        linha("avanca", status="IMPORTADO", cad=cad),
        linha("expede", status="FATURADO", cad=cad, fat="29/11/2026 12:00:00"),
        linha("anda", status="IMPORTADO", cad=cad),
        linha("parado", status="IMPORTADO", cad="29/11/2026 11:00:00", classif="B124_B110 - MIDEA"),
        linha("trava", status="AG. SEPARAÇÃO", cad=velho, onda="20/11/2026 09:00:00"),
        linha("volta", status="FATURADO", cad=cad, fat="29/11/2026 12:00:00"),
        linha("cancela", status="IMPORTADO", cad=cad),
        linha("fim", status="EXPEDIDO", cad=cad, fat="29/11/2026 12:00:00", exp="29/11/2026 13:00:00"),
        linha("saiu", status="EXPEDIDO", cad="31/10/2026 08:00:00", fat="31/10/2026 12:00:00", exp="31/10/2026 13:00:00"),
        linha("sumiu", status="IMPORTADO", cad=cad),
    ]
    atu = [
        linha("avanca", status="AG. SEPARAÇÃO", cad=cad, onda="29/11/2026 20:00:00"),
        linha("expede", status="EXPEDIDO", cad=cad, fat="29/11/2026 12:00:00", exp="30/11/2026 08:00:00"),
        linha("anda", status="COM CORTE", cad=cad),
        linha("parado", status="IMPORTADO", cad="29/11/2026 11:00:00"),
        linha("trava", status="AG. SEPARAÇÃO", cad=velho, onda="20/11/2026 09:00:00"),
        linha("volta", status="IMPORTADO", cad=cad),
        linha("cancela", status="CANCELADO", cad=cad),
        linha("fim", status="EXPEDIDO", cad=cad, fat="29/11/2026 12:00:00", exp="29/11/2026 13:00:00"),
        linha("novo", status="IMPORTADO", cad="30/11/2026 10:00:00"),
        linha("janela", status="IMPORTADO", cad="01/11/2026 00:10:00"),
    ]
    mud, m = _mudancas(regras, ant, atu)
    assert mud == {
        "avanca": "Avançou", "expede": "Expedido", "anda": "Andou na etapa", "parado": "Sem movimento",
        "trava": "Travado", "volta": "Voltou de etapa", "cancela": "Cancelado", "fim": "Concluído",
        "novo": "Entrou", "janela": "Entrou", "saiu": "Saiu da janela", "sumiu": "Não encontrado",
    }
    st = dict(zip(m["Pedido de Venda"], m["Status anterior"]))
    assert st["avanca"] == "1. Importado / Gerar Onda" and pd.isna(st["novo"])


def test_status_antigo_e_remapeado_pelas_regras_atuais(regras):
    """Base anterior gravada quando 'GERADA COM CORTE' não estava mapeado (Status Cockpit '0.')."""
    raw = _tratada_bytes(regras, [linha("x", status="GERADA COM CORTE")])
    df = pd.read_csv(io.BytesIO(raw), sep=";", dtype=str, compression="gzip", encoding="utf-8-sig")
    df["Status Cockpit"] = "0. Status não mapeado"
    buf = io.BytesIO()
    df.to_csv(buf, index=False, sep=";", encoding="utf-8-sig", compression="gzip")
    anterior = cockpit.ler_tratada(buf.getvalue())
    atual = cockpit.classificar_prazo(_base(regras, [linha("x", status="GERADA COM CORTE")]), regras, EXT_ATU)
    m = cockpit.comparar_bases(atual, anterior, regras)
    assert m.loc[0, "Status anterior"] == "1. Importado / Gerar Onda"
    assert m.loc[0, "Mudança"] == "Sem movimento"


def test_processar_com_anterior_gera_comparativo_e_colunas(regras):
    ant = cockpit.ler_tratada(_tratada_bytes(regras, [linha("a"), linha("b")]))
    conteudo = csv_bytes([linha("a", status="AG. SEPARAÇÃO", onda="29/11/2026 20:00:00"), linha("c")])
    _, dash = cockpit.processar(conteudo, "Exportacao_1796049121711.csv", regras,
                                anterior=ant, ext_anterior=EXT_ANT.to_pydatetime())
    c = dash["comparativo"]
    assert c["base_anterior"] == "2026-11-29T18:00:00"
    assert c["horas"] > 0
    res = pd.DataFrame(c["resumo"]["rows"], columns=c["resumo"]["cols"])
    assert res.groupby("Mudança")["pedidos"].sum().to_dict() == {"Avançou": 1, "Entrou": 1, "Não encontrado": 1}
    mat = pd.DataFrame(c["matriz"]["rows"], columns=c["matriz"]["cols"])
    assert set(mat.columns) >= {"Status anterior", "status", "pedidos"}
    pa = dash["pedidos_abertos"]
    assert "Mudança" in pa["cols"] and "Status anterior" in pa["cols"]


def test_base_mais_antiga_que_a_anterior_nao_compara(regras):
    ant = cockpit.ler_tratada(_tratada_bytes(regras, [linha("a")]))
    conteudo = csv_bytes([linha("a")])
    # Exportacao_1795989554551 = 29/11 18:59 — anterior "mais nova" que a atual
    _, dash = cockpit.processar(conteudo, "Exportacao_1795989554551.csv", regras,
                                anterior=ant, ext_anterior=pd.Timestamp("2026-11-30 11:00").to_pydatetime())
    assert dash["comparativo"] is None
    assert "Mudança" not in dash["pedidos_abertos"]["cols"]


def test_sem_anterior_comparativo_none(regras):
    _, dash = cockpit.processar(csv_bytes([linha("a")]), "x.csv", regras)
    assert dash["comparativo"] is None


def test_status_nao_mapeado_nao_vira_avanco_nem_volta(regras):
    ant = [linha("a", status="AG. SEPARAÇÃO", onda="29/11/2026 09:00:00"), linha("b", status="STATUS NOVO X")]
    atu = [linha("a", status="STATUS NOVO Y", onda="29/11/2026 09:00:00"), linha("b", status="AG. SEPARAÇÃO")]
    mud, _ = _mudancas(regras, ant, atu)
    assert mud == {"a": "Andou na etapa", "b": "Andou na etapa"}


def test_falha_no_comparativo_nao_derruba_o_processamento(regras):
    ant = pd.DataFrame({"Pedido de Venda": ["a"], "coluna": ["estranha"]})
    _, dash = cockpit.processar(csv_bytes([linha("a")]), "Exportacao_1796049121711.csv", regras,
                                anterior=ant, ext_anterior=EXT_ANT.to_pydatetime())
    assert dash["comparativo"] is None
    assert dash["qualidade"]["comparativo_erro"]

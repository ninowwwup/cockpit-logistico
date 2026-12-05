import csv
import gzip
import io
import json
import sys
from decimal import Decimal

import pandas as pd

from conftest import RAIZ, cockpit, csv_bytes, linha

sys.path.insert(0, str(RAIZ / "pipeline"))
import processar  # noqa: E402

PROPRIO = "O PROPRIO"
COLS_CUB = ["Pedido de Venda", "Cubagem (m³)", "Nota Fiscal", "Tipo do Documento", "Status da Nota Fiscal",
            "Transportadora", "Destinatário", "CNPJ/CPF do Destinatário", "CNPJ da Entrega", "Entrega", "Motorista"]


def cub_linha(pedido, nf, m3, transp="BRASPRESS TRANSPORTES URGENTES LTDA", status="IMPORTADO"):
    return {"Pedido de Venda": pedido, "Cubagem (m³)": m3, "Nota Fiscal": nf, "Tipo do Documento": "1",
            "Status da Nota Fiscal": status, "Transportadora": transp, "Destinatário": "CLIENTE SECRETO LTDA",
            "CNPJ/CPF do Destinatário": "12.345.678/0001-90", "CNPJ da Entrega": "98.765.432/0001-10",
            "Entrega": "ENTREGA DO CLIENTE SECRETO", "Motorista": "MOTORISTA FULANO"}


def cub_bytes(linhas):
    return pd.DataFrame(linhas, columns=COLS_CUB).astype(object).to_csv(index=False).encode("utf-8")


def principal(linhas, regras):
    """Dashboard (dict) de uma base principal sintética."""
    return cockpit.processar(csv_bytes(linhas), "Exportacao_1796049121711.csv", regras)[1]


def com_nf(l, nf):
    l["Nota Fiscal"] = nf
    return l


def df(t):
    return pd.DataFrame(t["rows"], columns=t["cols"])


# ----------------------------------------------------------------------------- leitura
def test_decimal_com_virgula():
    s = pd.Series(["0,045", "77,566", "1.234,567", "12.5", "0", "", None, "abc", " 3,5 "])
    r = cockpit.parse_decimal_br(s)
    assert list(r[[0, 1, 2, 3, 4, 8]]) == [0.045, 77.566, 1234.567, 12.5, 0.0, 3.5]
    assert r[[5, 6, 7]].isna().all()


def test_deteccao_pela_coluna_e_nao_pelo_nome():
    assert cockpit.detectar_tipo(cub_bytes([cub_linha("1", "1", "0,1")]), "Exportacao_1.csv") == "cubagem"
    assert cockpit.detectar_tipo(csv_bytes([linha("1")]), "cubagem.csv") == "base"
    assert cockpit.detectar_tipo(gzip.compress(cub_bytes([cub_linha("1", "1", "0,1")])), "x.csv.gz") == "cubagem"


def test_nome_da_transportadora_normalizado(regras):
    ls = [cub_linha("1", "1", "1,000", transp="CAXIAS CARGAS AEREAS LTDA."),
          cub_linha("2", "2", "2,000", transp="CAXIAS CARGAS AEREAS LTDA"),
          cub_linha("3", "3", "3,000", transp="  caxias  cargas aereas ltda.. "),
          cub_linha("4", "4", "4,000", transp="")]
    cub, q, _ = cockpit.tratar_cubagem(cockpit.ler_cubagem(cub_bytes(ls)), regras, "x.csv")
    assert set(cub["Transportadora"]) == {"CAXIAS CARGAS AEREAS LTDA", "(sem transportadora)"}
    assert list(cub["Cubagem m³"]) == [1.0, 2.0, 3.0, 4.0]
    assert q["linhas_lidas"] == 4


def test_extracao_vem_do_nome_do_arquivo(regras):
    _, _, ext = cockpit.tratar_cubagem(cockpit.ler_cubagem(cub_bytes([cub_linha("1", "1", "1")])), regras,
                                       "Exportacao_1796184800427.csv")
    assert ext.strftime("%Y-%m-%d %H:%M") == "2026-12-02 01:13"


# ----------------------------------------------------------------------------- cruzamento
def test_casa_por_pedido_e_depois_por_nota_fiscal(regras):
    dash = principal([
        com_nf(linha("P1"), "111"),
        com_nf(linha("P2"), "222"),                                   # sem pedido na cubagem: casa pela NF
        com_nf(linha("P3"), "333"),                                   # sem cubagem nenhuma
        com_nf(linha("P4", transp="RODONAVES TRANSPORTES E ENCOMENDAS"), "444"),
    ], regras)
    cub_b = cub_bytes([
        cub_linha("P1", "111", "1,500"),
        cub_linha("", "222", "2,250"),
        cub_linha("P4", "999", "10,000", transp="RODONAVES TRANSPORTES E ENCOMENDAS"),
        cub_linha("P9", "888", "7,000"),                              # pedido que não está em aberto na principal
    ])
    _, c = cockpit.processar_cubagem(cub_b, "Exportacao_1796184800427.csv", regras, dash)
    por = df(c["cruzado"]).groupby("Transportadora")[["pedidos", "com_cubagem", "m3"]].sum()
    assert por.loc["BRASPRESS TRANSPORTES URGENTES LTDA"].tolist() == [3, 2, 3.75]
    assert por.loc["RODONAVES TRANSPORTES E ENCOMENDAS"].tolist() == [1, 1, 10.0]
    cob = c["cobertura"]
    assert (cob["pedidos_abertos"], cob["com_cubagem"], cob["sem_cubagem"], cob["via_nota_fiscal"]) == (4, 3, 1, 1)
    assert cob["pct"] == 0.75
    assert cob["cubagem_sem_pedido"]["linhas"] == 1 and cob["cubagem_sem_pedido"]["m3"] == 7.0


def test_zeros_a_esquerda_nao_atrapalham_o_cruzamento(regras):
    dash = principal([com_nf(linha("0081485974"), "0081485974")], regras)
    _, c = cockpit.processar_cubagem(cub_bytes([cub_linha("", "81485974", "4,111")]), "x.csv", regras, dash)
    assert c["cobertura"]["com_cubagem"] == 1 and df(c["cruzado"])["m3"].sum() == 4.111


def test_cada_linha_da_cubagem_vale_para_um_so_pedido(regras):
    dash = principal([com_nf(linha("A"), "500"), com_nf(linha("B"), "500")], regras)
    _, c = cockpit.processar_cubagem(cub_bytes([cub_linha("", "500", "2,000")]), "x.csv", regras, dash)
    assert c["cobertura"]["com_cubagem"] == 1
    assert df(c["cruzado"])["m3"].sum() == 2.0


def test_so_pedidos_em_aberto_entram_no_cruzamento(regras):
    dash = principal([
        com_nf(linha("A", status="IMPORTADO"), "1"),
        com_nf(linha("B", status="FATURADO", fat="29/11/2026 09:00:00"), "2"),
        com_nf(linha("C", status="EXPEDIDO", fat="29/11/2026 09:00:00", exp="29/11/2026 10:00:00"), "3"),
        com_nf(linha("D", status="CANCELADO"), "4"),
    ], regras)
    ls = [cub_linha(p, str(i), "1,000") for i, p in enumerate("ABCD", 1)]
    _, c = cockpit.processar_cubagem(cub_bytes(ls), "x.csv", regras, dash)
    assert c["cobertura"]["pedidos_abertos"] == 2 and df(c["cruzado"])["m3"].sum() == 2.0
    assert c["cobertura"]["cubagem_sem_pedido"]["linhas"] == 2
    # filtro por etapa fica disponível para o painel
    assert set(df(c["cruzado"])["Status Cockpit"]) == {"1. Importado / Gerar Onda", "5. Faturado"}


def test_o_proprio_fica_fora_das_transportadoras(regras):
    ls = [linha("1"),
          com_nf(linha("T1", transp=PROPRIO, dest="SPRINGER CARRIER LTDA", status="AG. SEPARAÇÃO"), "9001")]
    dash = principal(ls, regras)
    _, c = cockpit.processar_cubagem(cub_bytes([
        cub_linha("1", "1", "1,000"),
        cub_linha("T1", "9001", "10,500", transp=PROPRIO),
    ]), "x.csv", regras, dash)
    assert PROPRIO not in set(df(c["cruzado"])["Transportadora"])
    assert df(c["cruzado"])["m3"].sum() == 1.0
    assert c["cobertura"]["cubagem_sem_pedido"]["linhas"] == 0  # O PROPRIO não conta como sem pedido
    assert "transferencias" not in c
    # a visão bruta (relatório manual) continua com tudo, inclusive O PROPRIO
    assert dict(zip(df(c["bruto"])["Transportadora"], df(c["bruto"])["m3"]))[PROPRIO] == 10.5


def test_sem_base_principal_so_a_visao_bruta(regras):
    _, c = cockpit.processar_cubagem(cub_bytes([cub_linha("1", "1", "1,000")]), "x.csv", regras, None)
    assert c["cruzado"] is None and c["cobertura"] is None
    assert c["bruto_total"] == {"linhas": 1, "m3": 1.0}


def test_recruzar_com_outra_base_principal(regras):
    cub_b = cub_bytes([cub_linha("A", "1", "2,000"), cub_linha("B", "2", "3,000")])
    _, c1 = cockpit.processar_cubagem(cub_b, "x.csv", regras, principal([com_nf(linha("A"), "1")], regras))
    c2 = cockpit.recruzar_cubagem(json.loads(json.dumps(c1)), principal([com_nf(linha("B"), "2")], regras), regras)
    assert df(c1["cruzado"])["m3"].sum() == 2.0 and df(c2["cruzado"])["m3"].sum() == 3.0
    assert c2["bruto"] == c1["bruto"] and c2["meta"]["data_extracao"] == c1["meta"]["data_extracao"]


# ----------------------------------------------------------------------------- visão bruta (tabela manual)
def test_total_bruto_e_a_soma_da_coluna(regras):
    ls = [cub_linha(str(i), str(i), m, transp=t) for i, (m, t) in enumerate([
        ("0,045", "A TRANSP"), ("268,888", "B TRANSP."), ("0,001", "B TRANSP"), ("1.000,500", "A TRANSP"),
        ("0", "C TRANSP"), ("", "C TRANSP"), ("12,125", PROPRIO)], 1)]
    _, c = cockpit.processar_cubagem(cub_bytes(ls), "x.csv", regras, None)
    esperado = sum(Decimal(v.replace(".", "").replace(",", ".") or "0") for v in
                   ["0,045", "268,888", "0,001", "1.000,500", "0", "", "12,125"])
    bruto = df(c["bruto"])
    assert round(bruto["m3"].sum(), 6) == float(esperado) == c["bruto_total"]["m3"]
    assert bruto["linhas"].sum() == 7
    assert dict(zip(bruto["Transportadora"], bruto["m3"])) == {
        "A TRANSP": 1000.545, "B TRANSP": 268.889, "C TRANSP": 0.0, PROPRIO: 12.125}


def test_bruto_pode_deixar_de_fora_as_transportadoras_excluidas(regras):
    regras = {**regras, "cubagem": {**regras["cubagem"], "bruto_inclui_transportadoras_excluidas": False}}
    _, c = cockpit.processar_cubagem(cub_bytes([cub_linha("1", "1", "1,000"),
                                                cub_linha("2", "2", "5,000", transp=PROPRIO)]), "x.csv", regras, None)
    assert PROPRIO not in set(df(c["bruto"])["Transportadora"])
    assert c["bruto_total"]["m3"] == 6.0  # o total do arquivo continua inteiro


# ----------------------------------------------------------------------------- privacidade
def test_anonimizacao_esvazia_so_as_colunas_pessoais(regras):
    conteudo = cub_bytes([cub_linha("1", "1", "1,500"), cub_linha("2", "2", "2,500")])
    anon, _ = cockpit.anonimizar_cubagem(conteudo, "x.csv", regras)
    rows = list(csv.DictReader(io.StringIO(anon.decode("utf-8-sig"))))
    for r in rows:   # só a lista branca: as colunas pessoais são descartadas, não esvaziadas
        assert set(r) <= set(regras["colunas_publicaveis"]["cubagem"])
        for c in ("Destinatário", "CNPJ/CPF do Destinatário", "CNPJ da Entrega", "Entrega", "Motorista"):
            assert c not in r
    assert [r["Cubagem (m³)"] for r in rows] == ["1,500", "2,500"]
    assert [r["Transportadora"] for r in rows] == ["BRASPRESS TRANSPORTES URGENTES LTDA"] * 2
    for nome in (b"CLIENTE SECRETO", b"12.345.678", b"MOTORISTA FULANO", b"ENTREGA DO CLIENTE"):
        assert nome not in anon


def test_saida_do_pipeline_nao_leva_dados_pessoais(regras):
    dash = principal([com_nf(linha("1"), "1")], regras)
    cub, c = cockpit.processar_cubagem(cub_bytes([cub_linha("1", "1", "1,500")]), "x.csv", regras, dash)
    txt = json.dumps(c, ensure_ascii=False) + cub.to_csv()
    for nome in ("CLIENTE SECRETO", "12.345.678", "MOTORISTA FULANO", "ENTREGA DO CLIENTE"):
        assert nome not in txt


# ----------------------------------------------------------------------------- fluxo do processar.py
def _entrada(tmp_path, nome, conteudo):
    p = tmp_path / "entrada" / nome
    p.parent.mkdir(exist_ok=True)
    p.write_bytes(conteudo)
    return p


def _pub(dados):
    return json.loads((dados / "publicado" / "cubagem.json").read_text("utf-8"))


def test_fluxo_principal_e_cubagem_se_recalculam_entre_si(tmp_path, regras):
    dados = tmp_path / "data"
    pr1 = _entrada(tmp_path, "Exportacao_1796049121711.csv", csv_bytes([com_nf(linha("A"), "1")]))
    cb = _entrada(tmp_path, "Exportacao_1796184800427.csv",
                  cub_bytes([cub_linha("A", "1", "2,000"), cub_linha("B", "2", "3,000")]))
    pr2 = _entrada(tmp_path, "Exportacao_1796190000000.csv", csv_bytes([com_nf(linha("B"), "2")]))

    # 1) principal sozinha: o painel segue sem cubagem
    processar.processar_arquivo(pr1, regras, dados)
    assert not (dados / "publicado" / "cubagem.json").exists()
    # 2) cubagem chega depois (detectada pela coluna, sem depender do nome): cruza com a última principal
    processar.processar_arquivo(cb, regras, dados)
    assert df(_pub(dados)["cruzado"])["m3"].sum() == 2.0
    # 3) só a principal muda: recalcula com a cubagem guardada
    processar.processar_arquivo(pr2, regras, dados)
    processar.recalcular_cubagem(dados, regras)
    c = _pub(dados)
    assert df(c["cruzado"])["m3"].sum() == 3.0
    assert c["meta"]["principal"]["arquivo"] == "Exportacao_1796190000000.csv"
    # a cubagem não entrou no histórico nem no índice da base principal
    assert [h["arquivo"] for h in json.loads((dados / "publicado" / "historico.json").read_text("utf-8"))] == [
        "Exportacao_1796049121711.csv", "Exportacao_1796190000000.csv"]
    assert [h["arquivo"] for h in json.loads((dados / "publicado" / "historico_cubagem.json").read_text("utf-8"))] == [
        "Exportacao_1796184800427.csv"]


def test_historico_da_cubagem_guarda_a_bruta_sem_dados_pessoais(tmp_path, regras):
    dados = tmp_path / "data"
    processar.processar_arquivo(_entrada(tmp_path, "Exportacao_1796184800427.csv", cub_bytes([cub_linha("A", "1", "2,000")])),
                                regras, dados)
    pasta = next((dados / "historico_cubagem").glob("*/*"))
    assert pasta.parent.name == "2026-12-02" and pasta.name == "0113__Exportacao_1796184800427"
    bruta = gzip.decompress((pasta / "bruta.csv.gz").read_bytes())
    assert b"CLIENTE SECRETO" not in bruta and b"MOTORISTA FULANO" not in bruta and b"2,000" in bruta
    tratada = gzip.decompress((pasta / "tratada.csv.gz").read_bytes())
    assert b"CLIENTE SECRETO" not in tratada
    assert not (dados / "historico").exists()  # não se mistura com as bases do Acompanhamento Geral


def test_reprocessar_tudo_refaz_a_cubagem(tmp_path, regras):
    dados = tmp_path / "data"
    processar.processar_arquivo(_entrada(tmp_path, "Exportacao_1796184800427.csv", cub_bytes([cub_linha("A", "1", "2,000")])),
                                regras, dados)
    (dados / "publicado" / "cubagem.json").unlink()
    processar.reprocessar_tudo(dados, regras)
    assert _pub(dados)["bruto_total"]["m3"] == 2.0
    assert len(json.loads((dados / "publicado" / "historico_cubagem.json").read_text("utf-8"))) == 1

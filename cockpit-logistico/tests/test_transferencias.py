import csv
import io

import pandas as pd

from conftest import bruto, cockpit, csv_bytes, linha

PROPRIO = "O PROPRIO"


def _linhas():
    return [
        linha("1", dest="JOAO CLIENTE"),
        linha("T1", transp=PROPRIO, dest="LOJA MIDEA SP", classif="B124_B110 - MIDEA", status="AG. SEPARAÇÃO",
              onda="29/11/2026 09:00:00"),
        linha("T2", transp="o próprio.", dest="CD EXTREMA", classif="B124_B999 - OUTRO", status="EXPEDIDO",
              fat="29/11/2026 10:00:00", exp="29/11/2026 11:00:00"),
    ]


def test_transferencias_saem_da_base_e_vem_em_lista_propria(regras):
    base, q, _, transf = cockpit.tratar(bruto(_linhas()), regras, "x.csv")
    assert list(base["Pedido de Venda"]) == ["1"]
    assert q["removido_transportadora_excluida"] == 2
    assert sorted(transf["Pedido de Venda"]) == ["T1", "T2"]
    t1 = transf.set_index("Pedido de Venda").loc["T1"]
    assert t1["Destinatário"] == "LOJA MIDEA SP"
    assert t1["Status Cockpit"] == "2. Separação Iniciada"
    assert t1["Depósito"] == "B110"
    assert transf.set_index("Pedido de Venda").loc["T2", "Depósito"] == "B999"  # qualquer depósito


def test_dashboard_publica_transferencias_com_destinatario(regras):
    ls = _linhas()
    ls[1]["Destinatário"] = ls[2]["Destinatário"] = "SPRINGER CARRIER LTDA"
    _, dash = cockpit.processar(csv_bytes(ls), "Exportacao_1796049121711.csv", regras)
    t = pd.DataFrame(dash["transferencias"]["rows"], columns=dash["transferencias"]["cols"])
    assert set(t["Destinatário"]) == {"SPRINGER CARRIER LTDA"}
    assert "Expedido em" in t.columns
    # o nome do cliente comum nunca aparece em lugar nenhum do painel
    assert "JOAO CLIENTE" not in str(dash)


def test_anonimizacao_mantem_destinatario_so_das_transferencias():
    conteudo = csv_bytes(_linhas())
    anon, _ = cockpit.anonimizar_bruta(conteudo, "x.csv", manter_transportadoras={PROPRIO},
                                       manter_destinatarios={"LOJA MIDEA SP", "CD EXTREMA"})
    rows = list(csv.DictReader(io.StringIO(anon.decode("utf-8-sig"))))
    dest = {r["Pedido de Venda"]: r["Destinatário"] for r in rows}
    assert dest == {"1": "(CLIENTE)", "T1": "LOJA MIDEA SP", "T2": "CD EXTREMA"}


def test_anonimizacao_sem_lista_de_internos_nao_deixa_nome_nenhum():
    """Sem destinatários internos configurados ninguém é interno: falha fechada (nunca aberta)."""
    anon, _ = cockpit.anonimizar_bruta(csv_bytes(_linhas()), "x.csv", manter_transportadoras={PROPRIO})
    rows = list(csv.DictReader(io.StringIO(anon.decode("utf-8-sig"))))
    assert {r["Destinatário"] for r in rows} == {"(CLIENTE)"}


def test_destinatario_externo_de_o_proprio_e_apagado_e_marcado_como_retirada(regras):
    ls = _linhas() + [linha("R1", transp=PROPRIO, dest="LOJA DO CLIENTE LTDA", classif="B158_B114 - LOJAS PA RAC")]
    ls[1]["Destinatário"] = "SPRINGER CARRIER LTDA"
    ls[2]["Destinatário"] = "SPRINGER CARRIER LTDA"
    _, dash = cockpit.processar(csv_bytes(ls), "x.csv", regras)
    t = pd.DataFrame(dash["transferencias"]["rows"], columns=dash["transferencias"]["cols"]).set_index("Pedido de Venda")
    assert t.loc["T1", "Destinatário"] == "SPRINGER CARRIER LTDA" and t.loc["T1", "Tipo"] == "Transferência"
    assert pd.isna(t.loc["R1", "Destinatário"]) and t.loc["R1", "Tipo"] == "Retirada pelo cliente"
    assert "LOJA DO CLIENTE" not in str(dash)
    anon, _ = cockpit.anonimizar_bruta(csv_bytes(ls), "x.csv", manter_transportadoras={PROPRIO},
                                       manter_destinatarios=set(regras["destinatarios_internos"]))
    assert b"LOJA DO CLIENTE" not in anon and b"SPRINGER CARRIER LTDA" in anon


def test_transferencia_sem_classificacao_tem_origem_legivel(regras):
    _, _, _, t = cockpit.tratar(bruto([linha("X", transp=PROPRIO, classif="")]), regras, "x.csv")
    assert t.loc[0, "Centro"] == "Sem classificação"


def test_base_so_com_transferencias_nao_quebra(regras):
    _, dash = cockpit.processar(csv_bytes([linha("T", transp=PROPRIO, dest="SPRINGER CARRIER LTDA")]), "x.csv", regras)
    assert dash["qualidade"]["linhas_tratadas"] == 0
    assert len(dash["transferencias"]["rows"]) == 1


def test_destinatario_em_branco_conta_como_transferencia(regras):
    """Bases antigas do histórico foram gravadas com o Destinatário apagado."""
    _, dash = cockpit.processar(csv_bytes([linha("T", transp=PROPRIO, dest="")]), "x.csv", regras)
    t = pd.DataFrame(dash["transferencias"]["rows"], columns=dash["transferencias"]["cols"])
    assert t.loc[0, "Tipo"] == "Transferência"


def test_transferencias_publicadas_levam_o_volume(regras):
    """O painel soma a coluna Vol (Qtde Volume) das transferências."""
    ls = _linhas()
    ls[1]["Qtde Volume"], ls[2]["Qtde Volume"] = "7", "5"
    _, dash = cockpit.processar(csv_bytes(ls), "x.csv", regras)
    t = pd.DataFrame(dash["transferencias"]["rows"], columns=dash["transferencias"]["cols"])
    assert t["Qtde Volume"].sum() == 12

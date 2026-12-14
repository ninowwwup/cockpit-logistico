"""SAP: ZSD042 (remessas liberadas/bloqueadas) e VL06O (saída de mercadorias) cruzadas com o WMS."""
import gzip
import io
import json
import sys

import pandas as pd
import pytest

from conftest import RAIZ, cockpit, csv_bytes, linha

sys.path.insert(0, str(RAIZ / "pipeline"))
import processar  # noqa: E402

PROPRIO = "O PROPRIO"
LIB = "Listas Liberadas para Embarque (Listas Impressas na Expedição)"
BLOQ = "Listas Bloqueadas para Fatur. (OV's ou Fornecs. c/Bloqueio Fat.)"
COLS_ZSD = ["Remessa", "Tipo doc.vendas", "Criado em", "Data de criação", "Hora da criação", "Preço crédito", "Nome", "Nome.1",
            "Material", "Qtd.remessa", "Documento referência", "Incoterms", "Escritório de vendas", "Região", "Centro",
            "Depósito", "Canal distribuição", "Bloq.Fat.Fornecimento", "Tipo de Lista"]
COLS_VL = ["Remessa", "Documento de compras", "Centro", "Depósito", "Recebedor mercadoria", "Nome recebedor merc.", "Qtd.remessa",
           "Material", "Canal distribuição", "Criado por", "Denominação de item", "Item", "Data SM", "UMB",
           "Status do picking", "St.atvd.admin.depós.", "St.mov.mercadorias"]
SEGREDOS = ["CLIENTE SECRETO SA", "99999,99", "LOJA DO RECEBEDOR", "999001", "USUARIO.SAP"]


def zl(remessa, lista=LIB, canal="24", criada="2026-12-01", hora="10:30:00", centro="B125", dep="B110", transp="RODONAVES",
       inc="CIF", bloqueio=None, material="M1", qtd="2", item_n=1):
    return {"Remessa": remessa, "Tipo doc.vendas": "ZVEN", "Criado em": criada, "Data de criação": criada, "Hora da criação": hora,
            "Preço crédito": "99999,99", "Nome": "CLIENTE SECRETO SA", "Nome.1": transp, "Material": material,
            "Qtd.remessa": qtd, "Documento referência": "1006528899", "Incoterms": inc, "Escritório de vendas": "B450",
            "Região": "SP", "Centro": centro, "Depósito": dep, "Canal distribuição": canal,
            "Bloq.Fat.Fornecimento": bloqueio, "Tipo de Lista": lista}


def vl(remessa, sm="C", centro="B101", dep="B114", canal="40", data_sm="2026-12-08", extra=None):
    d = {"Remessa": remessa, "Documento de compras": "1006554474", "Centro": centro, "Depósito": dep,
         "Recebedor mercadoria": "999001", "Nome recebedor merc.": "LOJA DO RECEBEDOR", "Qtd.remessa": "10",
         "Material": "M1", "Canal distribuição": canal, "Criado por": "USUARIO.SAP", "Denominação de item": "GAS",
         "Item": "10", "Data SM": data_sm, "UMB": "KG", "Status do picking": "C", "St.atvd.admin.depós.": "C",
         "St.mov.mercadorias": sm}
    d.update(extra or {})
    return d


def _df(linhas, cols):
    return pd.DataFrame(linhas, columns=cols if not linhas else list(dict.fromkeys(cols + list(linhas[0]))))


def zsd_csv(linhas, cols=COLS_ZSD):
    """CSV exportado: UTF-8 com BOM, ';', decimal vírgula, datas dd/mm/aaaa."""
    d = _df(linhas, cols).astype(object)
    d["Criado em"] = d["Criado em"].map(lambda s: pd.Timestamp(s).strftime("%d/%m/%Y"))
    d["Data de criação"] = d["Data de criação"].map(lambda s: pd.Timestamp(s).strftime("%d/%m/%Y"))
    d["Qtd.remessa"] = d["Qtd.remessa"].map(lambda s: str(s).replace(".", ","))
    return d.to_csv(index=False, sep=";").encode("utf-8-sig")


def vl_csv(linhas, cols=COLS_VL):
    d = _df(linhas, cols).astype(object)
    d["Data SM"] = d["Data SM"].map(lambda s: pd.Timestamp(s).strftime("%d/%m/%Y"))
    d["Qtd.remessa"] = d["Qtd.remessa"].map(lambda s: str(s).replace(".", ","))
    return d.to_csv(index=False, sep=";").encode("utf-8-sig")


def xlsx(linhas, cols):
    buf = io.BytesIO()
    d = _df(linhas, cols)
    for c in ("Criado em", "Data de criação", "Data SM"):
        if c in d.columns:
            d[c] = pd.to_datetime(d[c])
    d.to_excel(buf, index=False, sheet_name="Data")
    return buf.getvalue()


def wms(regras, linhas):
    """Base do WMS sintética no formato do cruzamento."""
    base, dash = cockpit.processar(csv_bytes(linhas), "Exportacao_1796434817321.csv", regras)
    return cockpit.wms_para_sap(dash, base)


def sap_de(regras, zsd_linhas=None, vl_linhas=None, w=None, nome_z="SAP_ZSD042_1796500000000.csv", nome_v="SAP_VL06O_1796500000000.csv"):
    z = v = None
    if zsd_linhas is not None:
        df, q, ext = cockpit.tratar_zsd042(cockpit.ler_sap(zsd_csv(zsd_linhas), nome_z)[1], regras, nome_z)
        z = {"df": df, "meta": {"arquivo": nome_z, "data_extracao": ext.strftime("%Y-%m-%dT%H:%M:%S"), "qualidade": q}}
    if vl_linhas is not None:
        df, q, ext = cockpit.tratar_vl06o(cockpit.ler_sap(vl_csv(vl_linhas), nome_v)[1], regras, nome_v)
        v = {"df": df, "meta": {"arquivo": nome_v, "data_extracao": ext.strftime("%Y-%m-%dT%H:%M:%S"), "qualidade": q}}
    return cockpit.montar_sap(z, v, w, regras)


def tab(t):
    return pd.DataFrame(t["rows"], columns=t["cols"])


def status_de(sap):
    return dict(zip(tab(sap["zsd042"]["remessas"])["Remessa"], tab(sap["zsd042"]["remessas"])["Status SAP"]))


# ----------------------------------------------------------------------------- detecção e leitura
def test_deteccao_pelas_colunas_e_nao_pelo_nome():
    assert cockpit.detectar_tipo(zsd_csv([zl("1")]), "Exportacao_1.csv") == "sap_zsd042"
    assert cockpit.detectar_tipo(vl_csv([vl("1")]), "qualquer.csv") == "sap_vl06o"
    assert cockpit.detectar_tipo(csv_bytes([linha("1")]), "SAP_ZSD042_1.csv") == "base"
    assert cockpit.detectar_tipo(gzip.compress(zsd_csv([zl("1")])), "x.csv.gz") == "sap_zsd042"


def test_deteccao_do_xlsx_original():
    assert cockpit.detectar_tipo(xlsx([zl("1")], COLS_ZSD), "zsd042.xlsx") == "sap_zsd042"
    assert cockpit.detectar_tipo(xlsx([vl("1")], COLS_VL), "VL06O.xlsx") == "sap_vl06o"


def test_arquivo_que_nao_e_sap_da_mensagem_clara():
    with pytest.raises(ValueError, match="ZSD042 nem a VL06O"):
        cockpit.ler_sap(b"a;b\n1;2\n", "x.csv")


def test_csv_e_xlsx_original_dao_a_mesma_tratada(regras):
    ls = [zl("8000000001", qtd="2"), zl("8000000001", qtd="3", material="M2"), zl("8000000002", lista=BLOQ, bloqueio="Z9 Bloq", canal="40")]
    a = cockpit.tratar_zsd042(cockpit.ler_sap(zsd_csv(ls), "SAP_ZSD042_1796500000000.csv")[1], regras, "SAP_ZSD042_1796500000000.csv")[0]
    b = cockpit.tratar_zsd042(cockpit.ler_sap(xlsx(ls, COLS_ZSD), "zsd042.xlsx")[1], regras, "zsd042.xlsx")[0]
    pd.testing.assert_frame_equal(a, b)
    assert list(a["Criada em"]) == ["2026-12-01T10:30:00"] * 2
    va = cockpit.tratar_vl06o(cockpit.ler_sap(vl_csv([vl("8000000001")]), "SAP_VL06O_1.csv")[1], regras, "x.csv")[0]
    vb = cockpit.tratar_vl06o(cockpit.ler_sap(xlsx([vl("8000000001")], COLS_VL), "VL06O.xlsx")[1], regras, "x.xlsx")[0]
    pd.testing.assert_frame_equal(va, vb)


def test_extracao_vem_do_nome_do_arquivo_ou_do_processamento(regras):
    z = cockpit.ler_sap(zsd_csv([zl("1")]), "x")[1]
    assert cockpit.tratar_zsd042(z, regras, "SAP_ZSD042_1796500000000.csv")[2].strftime("%Y-%m-%d %H:%M") == "2026-12-05 16:46"
    q = cockpit.tratar_zsd042(z, regras, "zsd042.xlsx")
    assert q[1]["data_extracao_origem"] == "horário do processamento"


# ----------------------------------------------------------------------------- agregação item -> remessa
def test_itens_viram_uma_linha_por_remessa(regras):
    ls = [zl("0008000000001", qtd="2"), zl("8000000001", qtd="3,5", material="M2"), zl("8000000002", qtd="1")]
    df = cockpit.tratar_zsd042(cockpit.ler_sap(zsd_csv(ls), "x.csv")[1], regras, "x.csv")[0]
    assert sorted(df["Remessa"]) == ["8000000001", "8000000002"]     # zeros à esquerda ignorados
    r = df.set_index("Remessa").loc["8000000001"]
    assert r["Itens"] == 2 and r["Qtd"] == 5.5
    assert r["Canal"] == "E-COMMERCE" and r["Centro SAP"] == "B125" and r["Depósito SAP"] == "B110"


def test_remessa_com_item_bloqueado_fica_bloqueada_com_o_motivo(regras):
    ls = [zl("1", lista=LIB), zl("1", lista=BLOQ, bloqueio="Z9 BR Bloq programação"), zl("1", lista=BLOQ, bloqueio="Z9 BR Bloq programação"),
          zl("2", lista=LIB, bloqueio="ignorado")]
    df = cockpit.tratar_zsd042(cockpit.ler_sap(zsd_csv(ls), "x.csv")[1], regras, "x.csv")[0].set_index("Remessa")
    assert df.loc["1", "Lista"] == "Bloqueada" and df.loc["1", "Bloqueio"] == "Z9 BR Bloq programação"
    assert df.loc["2", "Lista"] == "Liberada" and pd.isna(df.loc["2", "Bloqueio"])


def test_canal_pelo_canal_de_distribuicao(regras):
    ls = [zl("1", canal="24"), zl("2", canal="40"), zl("3", canal="19"), zl("4", canal="27")]
    df, q, _ = cockpit.tratar_zsd042(cockpit.ler_sap(zsd_csv(ls), "x.csv")[1], regras, "x.csv")
    assert dict(zip(df["Remessa"], df["Canal"])) == {"1": "E-COMMERCE", "2": "LOJAS", "3": "GARANTIA", "4": "Canal 27"}
    assert q["canais_nao_mapeados"] == {"27": 1}


# ----------------------------------------------------------------------------- pendente de integração
def test_liberada_fora_do_wms_e_pendente_de_integracao(regras):
    w = wms(regras, [linha("8000000001"), linha("8000000002")])
    sap = sap_de(regras, [zl("8000000001"), zl("8000000003", canal="40"), zl("8000000004", canal="19")], w=w)
    r = tab(sap["zsd042"]["remessas"]).set_index("Remessa")
    assert set(r.index) == {"8000000003", "8000000004"}           # a 1 está no WMS: integrada, fora da lista
    assert set(r["Status SAP"]) == {"0. Pendente de integração no WMS"}
    assert r.loc["8000000003", "Canal"] == "LOJAS" and r.loc["8000000004", "Canal"] == "GARANTIA"
    res = tab(sap["zsd042"]["resumo"])
    assert int(res[res["Status SAP"] == "Integrada no WMS"]["remessas"].sum()) == 1


def test_pedido_do_wms_com_zeros_a_esquerda_casa_com_a_remessa(regras):
    w = wms(regras, [linha("0008000000001")])
    sap = sap_de(regras, [zl("8000000001")], w=w)
    assert sap["zsd042"]["remessas"]["rows"] == []


def test_transferencia_do_wms_conta_como_integrada(regras):
    w = wms(regras, [linha("1"), linha("8000000009", transp=PROPRIO)])
    sap = sap_de(regras, [zl("8000000009")], w=w)
    assert sap["zsd042"]["remessas"]["rows"] == []


def test_remessa_anterior_ao_periodo_da_base_wms_nao_e_pendente(regras):
    w = wms(regras, [linha("1", cad="29/11/2026 08:00:00")])      # base WMS começa em 29/11
    sap = sap_de(regras, [zl("8000000001", criada="2026-10-07"), zl("8000000002", criada="2026-11-28", hora="23:59:00"),
                          zl("8000000003", criada="2026-11-29", hora="00:01:00")], w=w)
    s = status_de(sap)
    assert s["8000000001"] == "Fora do período da base WMS" and s["8000000002"] == "Fora do período da base WMS"
    assert s["8000000003"] == "0. Pendente de integração no WMS"
    assert sap["zsd042"]["cobertura"]["inicio_wms"] == "2026-11-29T00:00:00"


def test_bloqueada_no_sap_mostra_o_motivo_e_nao_vira_pendente(regras):
    w = wms(regras, [linha("1")])
    sap = sap_de(regras, [zl("8000000005", lista=BLOQ, bloqueio="33 CS Ag Agendamento", canal="40"),
                          zl("1", lista=BLOQ, bloqueio="Z9 BR Bloq programação")], w=w)
    r = tab(sap["zsd042"]["remessas"]).set_index("Remessa")
    assert set(r["Status SAP"]) == {"Bloqueada no SAP"}
    assert r.loc["8000000005", "Bloqueio"] == "33 CS Ag Agendamento"
    assert r.loc["1", "Bloqueio"] == "Z9 BR Bloq programação"


def test_centro_do_sap_e_do_wms_aparecem_lado_a_lado(regras):
    w = wms(regras, [linha("8000000001", classif="B124_B110 - MIDEA")])
    sap = sap_de(regras, [zl("8000000001", centro="B125", dep="B110")], w=w)
    m = tab(sap["zsd042"]["mapa_centros"]).iloc[0]
    assert (m["Centro SAP"], m["Centro WMS"], m["Depósito WMS"]) == ("B125", "B124", "B110")
    b = sap_de(regras, [zl("8000000009", lista=BLOQ, bloqueio="Z9")], w=wms(regras, [linha("8000000009", classif="B124_B110 - MIDEA")]))
    r = tab(b["zsd042"]["remessas"]).iloc[0]
    assert (r["Centro SAP"], r["Centro WMS"]) == ("B125", "B124")


def test_sem_base_do_wms_nao_aponta_pendencia(regras):
    sap = sap_de(regras, [zl("1"), zl("2", lista=BLOQ, bloqueio="Z9")], w=None)
    assert status_de(sap) == {"2": "Bloqueada no SAP"}               # sem WMS não dá para dizer o que está pendente
    res = tab(sap["zsd042"]["resumo"])
    assert set(res["Status SAP"]) == {"Sem base WMS para cruzar", "Bloqueada no SAP"}
    assert sap["zsd042"]["cobertura"]["cruzado_com_wms"] is False


def test_pendencias_refeitas_quando_a_base_do_wms_muda(regras):
    sap = sap_de(regras, [zl("8000000001")], w=wms(regras, [linha("1")]))
    assert status_de(sap) == {"8000000001": "0. Pendente de integração no WMS"}
    novo = cockpit.recruzar_sap(sap, wms(regras, [linha("1"), linha("8000000001")]), regras)
    assert novo["zsd042"]["remessas"]["rows"] == []


# ----------------------------------------------------------------------------- VL06O x transferências
def _transf(**kw):
    return linha(transp=PROPRIO, dest="SPRINGER CARRIER LTDA", **kw)


def test_status_da_sm_das_transferencias(regras):
    ls = [_transf(pedido="8000000001"), _transf(pedido="8000000002"), _transf(pedido="8000000003"), _transf(pedido="8000000004")]
    w = wms(regras, ls + [linha("1")])
    sap = sap_de(regras, None, [vl("8000000001", "C"), vl("8000000002", "A"), vl("8000000002", "C"), vl("8000000003", "A")], w=w)
    t = tab(sap["transferencias"]).set_index("Pedido de Venda")
    assert t.loc["8000000001", "SM"] == "Concluído"
    assert t.loc["8000000002", "SM"] == "Aberto (não faturado)"      # um item aberto basta
    assert t.loc["8000000003", "SM"] == "Aberto (não faturado)"
    assert t.loc["8000000004", "SM"] == "Sem VL06O"
    assert sap["transferencias_resumo"] | {} == {**sap["transferencias_resumo"], "total": 4, "concluidas": 1, "abertas": 2, "sem_vl06o": 1}
    assert t.loc["8000000001", "Data SM"] == "2026-12-08"
    assert (t.loc["8000000001", "Centro VL06O"], t.loc["8000000001", "Depósito VL06O"]) == ("B101", "B114")
    # Saída Mercads. = Data SM quando St.mov = C; em A a Data SM é só a planejada
    assert t.loc["8000000001", "Saída Mercads."] == "2026-12-08"
    assert t.loc["8000000002", "Data SM"] == "2026-12-08" and pd.isna(t.loc["8000000002", "Saída Mercads."])
    assert pd.isna(t.loc["8000000004", "Data SM"]) and pd.isna(t.loc["8000000004", "Saída Mercads."])
    assert "Criada em" not in t.columns and "Fonte criação" not in t.columns       # sem coluna 'Remessa criada'


def test_vl06o_ignora_colunas_antigas_e_sm_concluida_vira_saida(regras):
    """Mesmo que o arquivo traga colunas extras (layouts antigos), só Data SM e St.mov.mercadorias valem."""
    cols = COLS_VL + ["Data efetiva SM", "Data de criação", "Incoterms"]
    v = vl("8000000001", "C", data_sm="2026-12-08", extra={"Data efetiva SM": "2026-12-09", "Data de criação": "2026-12-02", "Incoterms": "fob"})
    w = wms(regras, [_transf(pedido="8000000001")])
    z = cockpit.tratar_vl06o(cockpit.ler_sap(vl_csv([v], cols), "x.csv")[1], regras, "x.csv")
    assert list(z[0].columns) == cockpit.COLS_VL and "colunas" not in z[1]
    sap = cockpit.montar_sap(None, {"df": z[0], "meta": {"arquivo": "x", "data_extracao": "2026-12-05T10:00:00", "qualidade": z[1]}}, w, regras)
    t = tab(sap["transferencias"]).iloc[0]
    assert t["Saída Mercads."] == "2026-12-08" and t["Data SM"] == "2026-12-08"
    assert pd.isna(t["Incoterm"]) and not bool(t["FOB"])


def test_fob_vem_da_zsd042_pela_remessa(regras):
    w = wms(regras, [_transf(pedido="8000000001"), _transf(pedido="8000000002"), _transf(pedido="8000000003")])
    sap = sap_de(regras, [zl("8000000001", inc="FOB", criada="2026-12-02"), zl("8000000002", inc="CIF")],
                 [vl("8000000001"), vl("8000000003")], w=w)
    t = tab(sap["transferencias"]).set_index("Pedido de Venda")
    assert bool(t.loc["8000000001", "FOB"]) and t.loc["8000000001", "Incoterm"] == "FOB"
    assert not bool(t.loc["8000000002", "FOB"]) and not bool(t.loc["8000000003", "FOB"])
    r = sap["transferencias_resumo"]
    assert (r["fob"], r["com_incoterm"]) == (1, 2)


def test_transferencias_publicadas_levam_carga_e_nao_destinatario_nem_onda(regras):
    l1 = _transf(pedido="8000000001")
    l1["Carga"], l1["Onda"] = "7838", "135895"
    sap = sap_de(regras, None, [vl("8000000001")], w=wms(regras, [l1]))
    cols = sap["transferencias"]["cols"]
    assert "Carga" in cols and "Destinatário" not in cols and "Onda" not in cols
    assert tab(sap["transferencias"]).loc[0, "Carga"] == "7838"
    assert "SPRINGER CARRIER" not in json.dumps(sap, ensure_ascii=False)


def test_sem_vl06o_todas_as_transferencias_ficam_sem_vl06o(regras):
    sap = sap_de(regras, [zl("1")], None, w=wms(regras, [_transf(pedido="8000000001")]))
    assert set(tab(sap["transferencias"])["SM"]) == {"Sem VL06O"}


# ----------------------------------------------------------------------------- privacidade e histórico
def _entrada(tmp_path, nome, conteudo):
    p = tmp_path / nome
    p.write_bytes(conteudo)
    return p


def test_nada_pessoal_chega_ao_historico_nem_ao_publicado(tmp_path, regras):
    dados = tmp_path / "data"
    processar.processar_arquivo(_entrada(tmp_path, "SAP_ZSD042_1796500000000.csv", zsd_csv([zl("8000000001"), zl("8000000002", lista=BLOQ, bloqueio="Z9")])), regras, dados)
    processar.processar_arquivo(_entrada(tmp_path, "VL06O.xlsx", xlsx([vl("8000000001")], COLS_VL)), regras, dados)
    textos = []
    for arq in dados.rglob("*"):
        if arq.is_file():
            b = arq.read_bytes()
            textos.append(gzip.decompress(b).decode("utf-8-sig") if arq.suffix == ".gz" else b.decode("utf-8"))
    tudo = "\n".join(textos)
    for segredo in SEGREDOS:
        assert segredo not in tudo, segredo
    assert "RODONAVES" in tudo                                      # a transportadora (Nome.1) fica
    bruta = next((dados / "historico_sap").glob("*/*ZSD042*/bruta.csv.gz"))
    cab = gzip.decompress(bruta.read_bytes()).decode("utf-8-sig").splitlines()[0]
    assert "Nome;" not in cab and "Nome.1" in cab                   # lista branca: a coluna do cliente nem existe mais
    assert "Região" not in cab and "Preço" not in cab


def test_anonimizacao_guarda_so_a_lista_branca_de_colunas(regras):
    anon, _ = cockpit.anonimizar_sap(zsd_csv([zl("1"), zl("2")]), "x.csv", regras=regras)
    d = pd.read_csv(io.BytesIO(anon), sep=";", dtype=str, encoding="utf-8-sig")
    assert "Nome" not in d.columns and "Preço crédito" not in d.columns and "Região" not in d.columns
    assert set(d.columns) <= set(regras["colunas_publicaveis"]["sap_zsd042"])
    assert set(d["Nome.1"]) == {"RODONAVES"} and list(d["Remessa"]) == ["1", "2"]
    anon_x, nome = cockpit.anonimizar_sap(xlsx([vl("1")], COLS_VL), "VL06O.xlsx", regras=regras)
    d = pd.read_csv(io.BytesIO(anon_x), sep=";", dtype=str, encoding="utf-8-sig")
    assert nome == "VL06O.csv" and "Recebedor mercadoria" not in d.columns and "Criado por" not in d.columns
    assert set(d.columns) <= set(regras["colunas_publicaveis"]["sap_vl06o"])
    assert d["Centro"].iloc[0] == "B101"


def test_historico_sap_e_cruzamento_com_a_ultima_base_do_wms(tmp_path, regras):
    dados = tmp_path / "data"
    entrada = tmp_path / "entrada"
    entrada.mkdir()
    # base principal já publicada
    (entrada / "Exportacao_1796434817321.csv").write_bytes(csv_bytes([linha("8000000001", cad="01/12/2026 08:00:00"), _transf(pedido="8000000010")]))
    processar.processar_arquivo(entrada / "Exportacao_1796434817321.csv", regras, dados)
    processar.processar_arquivo(_entrada(entrada, "SAP_ZSD042_1796500000000.csv", zsd_csv([zl("8000000001"), zl("8000000002", canal="40")])), regras, dados)
    processar.processar_arquivo(_entrada(entrada, "SAP_VL06O_1796500000001.csv", vl_csv([vl("8000000010", "A")])), regras, dados)
    sap = json.loads((dados / "publicado" / "sap.json").read_text("utf-8"))
    assert status_de(sap) == {"8000000002": "0. Pendente de integração no WMS"}
    assert tab(sap["transferencias"]).loc[0, "SM"] == "Aberto (não faturado)"
    assert sap["meta"]["zsd042"]["data_extracao"] == "2026-12-05T16:46:40"
    idx = json.loads((dados / "publicado" / "historico_sap.json").read_text("utf-8"))
    assert {h["tipo"] for h in idx} == {"zsd042", "vl06o"}
    pastas = sorted(p.name for p in (dados / "historico_sap").glob("*/*"))
    assert len(pastas) == 2

    # chega uma base principal nova com a remessa 2: o cruzamento é refeito com a última ZSD042
    (entrada / "Exportacao_1796438417321.csv").write_bytes(csv_bytes([linha("8000000001", cad="01/12/2026 08:00:00"), linha("8000000002", cad="01/12/2026 09:00:00")]))
    processar.processar_arquivo(entrada / "Exportacao_1796438417321.csv", regras, dados)
    processar.recalcular_sap(dados, regras)
    sap = json.loads((dados / "publicado" / "sap.json").read_text("utf-8"))
    assert sap["zsd042"]["remessas"]["rows"] == []


def test_sap_recalculado_sem_nenhuma_base_sap_nao_faz_nada(tmp_path, regras):
    assert processar.recalcular_sap(tmp_path / "data", regras) is None


def test_reprocessar_sap_refaz_o_historico_com_as_regras_atuais(tmp_path, regras):
    dados = tmp_path / "data"
    processar.processar_arquivo(_entrada(tmp_path, "SAP_ZSD042_1796500000000.csv", zsd_csv([zl("1", canal="27")])), regras, dados)
    novas = json.loads(json.dumps(regras))
    novas["sap"]["canais_distribuicao"]["27"] = "LOJAS"
    assert processar.reprocessar_sap(dados, novas) == 1
    sap = json.loads((dados / "publicado" / "sap.json").read_text("utf-8")) if (dados / "publicado" / "sap.json").exists() else None
    tratada = cockpit.ler_tratada_sap(next((dados / "historico_sap").glob("*/*/tratada.csv.gz")).read_bytes())
    assert list(tratada["Canal"]) == ["LOJAS"]


# ----------------------------------------------------------------------------- workflow
def test_workflow_processa_sap():
    yaml = pytest.importorskip("yaml")
    for caminho in (RAIZ.parent / ".github" / "workflows" / "publicar.yml", RAIZ / "setup" / "publicar.yml"):
        if not caminho.exists():
            continue
        wf = yaml.safe_load(caminho.read_text("utf-8"))
        paths = (wf.get("on") or wf.get(True))["push"]["paths"]
        # SAP_*.csv chega em data/entrada do branch `dados`; o marcador em data/fila (main) dispara o processamento
        assert any(p.endswith("data/fila/**") for p in paths)


def test_vl06o_xlsx_original_chega_ate_a_saida_de_mercadorias(regras):
    """Importar base com o .xlsx original da VL06O: status pelo St.mov.mercadorias, data pela Data SM."""
    w = wms(regras, [_transf(pedido="8000000001"), _transf(pedido="8000000002")])
    xl = xlsx([vl("8000000001", "C", data_sm="2026-12-08"), vl("8000000002", "A", data_sm="2026-12-10")], COLS_VL)
    tipo, _tratada, sap = cockpit.processar_sap(xl, "VL06O.xlsx", regras, w)
    assert tipo == "sap_vl06o"
    t = tab(sap["transferencias"]).set_index("Pedido de Venda")
    assert (t.loc["8000000001", "SM"], t.loc["8000000001", "Saída Mercads."]) == ("Concluído", "2026-12-08")
    assert t.loc["8000000002", "Data SM"] == "2026-12-10" and pd.isna(t.loc["8000000002", "Saída Mercads."])


def test_remessa_de_pedido_removido_pela_regra_de_deposito_nao_e_pendente(regras):
    """Pedido que o WMS recebeu mas o Cockpit não acompanha (outro depósito) não é 'Pendente de integração'."""
    ls = [linha("8000000001", cad="01/12/2026 08:00:00"),
          linha("8000000005", classif="B777_B999 - OUTRO DEPOSITO", cad="01/12/2026 08:00:00")]
    base, dash = cockpit.processar(csv_bytes(ls), "Exportacao_1796434817321.csv", regras)
    assert list(base["Pedido de Venda"]) == ["8000000001"]
    assert dash["qualidade"]["pedidos_fora_do_escopo"] == ["8000000001"[:-1] + "5"]
    sap = sap_de(regras, [zl("8000000001"), zl("8000000005"), zl("8000000009")], w=cockpit.wms_para_sap(dash, base))
    z = tab(sap["zsd042"]["remessas"]).set_index("Remessa")
    assert "8000000005" not in z.index and "8000000001" not in z.index           # só aparece o que exige ação
    assert list(z.index) == ["8000000009"] and z.loc["8000000009", "Status SAP"] == "0. Pendente de integração no WMS"
    resumo = tab(sap["zsd042"]["resumo"])
    assert resumo.loc[resumo["Status SAP"] == "Integrada no WMS", "remessas"].sum() == 2


# ----------------------------------------------------------------------------- botão de importação explícito
def test_validar_tipo_aceita_o_arquivo_certo_em_cada_botao():
    assert cockpit.validar_tipo(zsd_csv([zl("1")]), "a.csv", "sap_zsd042") == ("sap_zsd042", None)
    assert cockpit.validar_tipo(vl_csv([vl("1")]), "a.csv", "sap_vl06o") == ("sap_vl06o", None)
    assert cockpit.validar_tipo(csv_bytes([linha("1")]), "a.csv", "base") == ("base", None)


def test_validar_tipo_aponta_o_botao_certo_quando_o_arquivo_e_outro():
    det, msg = cockpit.validar_tipo(vl_csv([vl("1")]), "a.csv", "sap_zsd042")
    assert det == "sap_vl06o" and "parece ser VL06O (SAP), não ZSD042 (SAP)" in msg and "use o botão VL06O" in msg
    det, msg = cockpit.validar_tipo(zsd_csv([zl("1")]), "a.csv", "base")
    assert det == "sap_zsd042" and "use o botão ZSD042" in msg
    det, msg = cockpit.validar_tipo(csv_bytes([linha("1")]), "a.csv", "sap_vl06o")
    assert det == "base" and "não parece ser VL06O (SAP)" in msg and "St.mov.mercadorias" in msg
    det, msg = cockpit.validar_tipo(xlsx([zl("1")], COLS_ZSD), "zsd042.xlsx", "sap_vl06o")
    assert det == "sap_zsd042" and "use o botão ZSD042" in msg


def test_validar_tipo_rejeita_tipo_desconhecido():
    with pytest.raises(ValueError):
        cockpit.validar_tipo(b"", "a.csv", "outro")

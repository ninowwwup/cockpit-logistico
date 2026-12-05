"""Anonimização única (pipeline = navegador), lista branca de colunas e marcador de cliente."""
import csv
import gzip
import io
import json
import sys

import pandas as pd

from conftest import RAIZ, bruto, cockpit, csv_bytes, linha

sys.path.insert(0, str(RAIZ / "pipeline"))
import processar  # noqa: E402

PROPRIO = "O PROPRIO"
INTERNO = "SPRINGER CARRIER LTDA"
NOME = "Exportacao_1796049121711.csv"


def _linhas():
    return [
        linha("1", dest="JOAO DA SILVA"),
        linha("2", dest="MARIA CLIENTE", transp="OUTRA TRANSP"),
        linha("T1", transp=PROPRIO, dest=INTERNO, status="EXPEDIDO", exp="29/11/2026 11:00:00", fat="29/11/2026 10:00:00"),
        linha("R1", transp=PROPRIO, dest="LOJA DO CLIENTE LTDA", classif="B158_B114 - LOJAS PA RAC"),
        linha("R2", transp=PROPRIO, dest="OUTRO CLIENTE SA"),
    ]


def _tipos(dash):
    t = pd.DataFrame(dash["transferencias"]["rows"], columns=dash["transferencias"]["cols"])
    return dict(zip(t["Pedido de Venda"], t["Tipo"]))


def test_bruta_anonimizada_e_original_dao_o_mesmo_resultado(regras):
    """Reprocessar a bruta anonimizada tem de dar os mesmos tipos (Transferência x Retirada) que a original."""
    raw = csv_bytes(_linhas())
    anon, _ = cockpit.anonimizar(raw, NOME, regras)
    assert b"JOAO DA SILVA" not in anon and b"LOJA DO CLIENTE" not in anon and b"(CLIENTE)" in anon
    assert INTERNO.encode() in anon                                  # interno de transferência fica
    _, d_raw = cockpit.processar(raw, NOME, regras)
    _, d_anon = cockpit.processar(anon, NOME, regras)
    esperado = {"T1": "Transferência", "R1": "Retirada pelo cliente", "R2": "Retirada pelo cliente"}
    assert _tipos(d_raw) == _tipos(d_anon) == esperado
    assert d_raw["transferencias"]["rows"] == d_anon["transferencias"]["rows"]


def test_lista_de_internos_vazia_nao_deixa_nome_nenhum(regras):
    regras = {**regras, "destinatarios_internos": []}
    anon, _ = cockpit.anonimizar(csv_bytes(_linhas()), NOME, regras)
    rows = list(csv.DictReader(io.StringIO(anon.decode("utf-8-sig"))))
    assert {r["Destinatário"] for r in rows} == {"(CLIENTE)"}
    # e o painel trata todo O PROPRIO como retirada (falha fechada), igual para a original e para a anonimizada
    _, d1 = cockpit.processar(csv_bytes(_linhas()), NOME, regras)
    _, d2 = cockpit.processar(anon, NOME, regras)
    assert set(_tipos(d1).values()) == set(_tipos(d2).values()) == {"Retirada pelo cliente"}


def test_destinatario_ja_vazio_continua_vazio(regras):
    anon, _ = cockpit.anonimizar(csv_bytes([linha("1", dest="")]), NOME, regras)
    assert list(csv.DictReader(io.StringIO(anon.decode("utf-8-sig"))))[0]["Destinatário"] == ""


def test_pipeline_e_navegador_usam_a_mesma_funcao_com_os_mesmos_argumentos(tmp_path, regras):
    """O worker chama cockpit.anonimizar(dados, nome, REGRAS); o pipeline também: bytes idênticos na bruta."""
    raw = csv_bytes(_linhas())
    navegador, _ = cockpit.anonimizar(raw, NOME, regras)
    arq = tmp_path / NOME
    arq.write_bytes(raw)
    processar.processar_arquivo(arq, regras, tmp_path / "data")
    guardada = gzip.decompress(next((tmp_path / "data" / "historico").glob("*/*/bruta.*.gz")).read_bytes())
    assert guardada == navegador
    src = (RAIZ / "site" / "assets" / "worker.js").read_text("utf-8")
    assert "cockpit.anonimizar(" in src
    assert "anonimizar_bruta(" not in src and "anonimizar_cubagem(" not in src and "anonimizar_sap(" not in src


def test_coluna_desconhecida_da_base_principal_e_descartada(regras):
    d = bruto(_linhas())
    d["Valor Total da NF"] = "1234,56"
    d["Cidade do Destinatário"] = "SAO PAULO"
    d["Observação"] = "ligar para o fulano 11 99999-0000"
    d["Usuário de Separação"] = "fulano.silva"
    anon, _ = cockpit.anonimizar(d.to_csv(index=False).encode(), NOME, regras)
    cab = anon.decode("utf-8-sig").splitlines()[0].split(",")
    assert cab == regras["colunas_publicaveis"]["base"]
    for s in (b"1234,56", b"SAO PAULO", b"fulano", b"99999"):
        assert s not in anon


def test_colunas_pessoais_da_cubagem_nunca_sobrevivem(regras):
    cols = ["Pedido de Venda", "Nota Fiscal", "Carga", "Cubagem (m³)", "Transportadora", "Status da Nota Fiscal",
            "Cadastrada em", "Valor Total da NF", "Cidade do Destinatário", "UF do Destinatário", "Observação",
            "Usuário de Separação", "Criado por", "CNPJ do Destinatário", "Destinatário", "Coluna Nova Qualquer"]
    linhas = [["1", "2", "9", "0,5", "TRANSP X", "IMPORTADO", "01/12/2026 10:00:00", "1234,56", "SAO PAULO", "SP",
               "OBS PESSOAL", "fulano.silva", "beltrano", "12.345.678/0001-90", "CLIENTE SECRETO", "XYZ"]]
    raw = pd.DataFrame(linhas, columns=cols).to_csv(index=False, sep=";").encode("utf-8-sig")
    anon, _ = cockpit.anonimizar(raw, "c.csv", regras)
    d = pd.read_csv(io.BytesIO(anon), sep=";", dtype=str, encoding="utf-8-sig")
    assert list(d.columns) == regras["colunas_publicaveis"]["cubagem"]
    texto = anon.decode("utf-8-sig")
    for s in ("1234,56", "SAO PAULO", "OBS PESSOAL", "fulano", "beltrano", "12.345.678", "CLIENTE SECRETO", "XYZ"):
        assert s not in texto
    # e o pipeline continua lendo a bruta anonimizada
    _, q, _ = cockpit.tratar_cubagem(cockpit.ler_cubagem(anon, "c.csv"), regras, "c.csv")
    assert q["m3_total"] == 0.5


def test_sap_colunas_novas_sao_descartadas_e_cabecalho_duplicado_vira_nome_1(regras):
    bruto_sap = ("Remessa;Nome;Nome;Tipo de Lista;Canal distribuição;Região;Cidade;Criado por;Qtd.remessa\n"
                 "1;CLIENTE X;TRANSP Y;LIBERADA;24;SP;SAO PAULO;fulano;2,5\n").encode("utf-8-sig")
    anon, _ = cockpit.anonimizar(bruto_sap, "s.csv", regras)
    d = pd.read_csv(io.BytesIO(anon), sep=";", dtype=str, encoding="utf-8-sig")
    assert list(d.columns) == ["Remessa", "Nome.1", "Tipo de Lista", "Canal distribuição", "Qtd.remessa"]
    assert d["Nome.1"].iloc[0] == "TRANSP Y" and b"CLIENTE X" not in anon and b"fulano" not in anon
    vl = "Remessa;Recebedor mercadoria;St.mov.mercadorias;Data SM;Centro;Observação\n1;LOJA;C;01/12/2026;B1;oi\n".encode("utf-8-sig")
    anon, _ = cockpit.anonimizar(vl, "v.csv", regras)
    assert anon.decode("utf-8-sig").splitlines()[0] == "Remessa;St.mov.mercadorias;Data SM;Centro"


def test_historico_e_publicado_nao_levam_colunas_fora_da_lista_branca(tmp_path, regras):
    d = bruto(_linhas())
    d["Valor Total da NF"] = "98765,43"
    d["Observação"] = "OBS SECRETA"
    arq = tmp_path / NOME
    arq.write_bytes(d.to_csv(index=False).encode())
    dados = tmp_path / "data"
    processar.processar_arquivo(arq, regras, dados)
    tudo = ""
    for f in dados.rglob("*"):
        if f.is_file():
            b = f.read_bytes()
            tudo += (gzip.decompress(b) if f.suffix == ".gz" else b).decode("utf-8-sig")
    for s in ("98765", "OBS SECRETA", "JOAO DA SILVA", "MARIA CLIENTE", "LOJA DO CLIENTE", "OUTRO CLIENTE SA"):
        assert s not in tudo, s


def test_xlsx_anonimizado_vira_csv_com_o_mesmo_resultado(regras):
    buf = io.BytesIO()
    bruto(_linhas()).to_excel(buf, index=False)
    anon, nome = cockpit.anonimizar(buf.getvalue(), "Exportacao_1796049121711.xlsx", regras)
    assert nome.endswith(".csv") and b"JOAO DA SILVA" not in anon
    _, d1 = cockpit.processar(buf.getvalue(), "Exportacao_1796049121711.xlsx", regras)
    _, d2 = cockpit.processar(anon, nome, regras)
    assert _tipos(d1) == _tipos(d2)


def test_whitelist_do_robo_e_a_das_regras(regras):
    sys.path.insert(0, str(RAIZ / "robo"))
    import parse_sap
    assert set(parse_sap.MANTER["zsd042"]) == set(regras["colunas_publicaveis"]["sap_zsd042"])
    assert set(parse_sap.MANTER["vl06o"]) == set(regras["colunas_publicaveis"]["sap_vl06o"])

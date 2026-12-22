"""Link da diretoria: publicado/painel_diretoria.json só com agregados do Acompanhamento Geral por canal."""
import json
import sys

from conftest import RAIZ, csv_bytes, linha

sys.path.insert(0, str(RAIZ / "pipeline"))
import processar  # noqa: E402
from test_sap import sap_de, wms, zl  # noqa: E402

ARQ = "Exportacao_1796049121711.csv"      # 30/11/2026 11:32
CANAIS = ["E-COMMERCE", "LOJAS", "GARANTIA"]
PROIBIDAS = ("pedido", "remessa", "destinat", "transportadora", "cliente", "nota", "onda")


def _linhas():
    return [linha(f"P{i:04d}", cad="29/11/2026 08:00:00") for i in range(6)] + \
        [linha("L0001", classif="B137_B137 - MIDEA", status="EM SEPARACAO", cad="29/11/2026 09:00:00"),
         linha("L0002", classif="B137_B137 - MIDEA", cad="30/11/2026 09:00:00")]


def _processa(tmp_path, regras, linhas=None):
    dados = tmp_path / "data"
    (tmp_path / ARQ).write_bytes(csv_bytes(linhas or _linhas()))
    dash = processar.processar_arquivo(tmp_path / ARQ, regras, dados)
    return dados, dash


def _pub(dados):
    return json.loads((dados / "publicado" / "painel_diretoria.json").read_text("utf-8"))


def test_painel_diretoria_escrito(tmp_path, regras):
    dados, dash = _processa(tmp_path, regras)
    p = _pub(dados)
    assert set(p["meta"]) >= {"data_extracao", "processado_em", "arquivo"}
    assert p["meta"]["data_extracao"] == dash["meta"]["data_extracao"] and p["meta"]["arquivo"] == ARQ
    assert [c["canal"] for c in p["canais"]] == CANAIS
    for c in p["canais"]:
        assert {"canal", "total", "status", "linhas", "totais_status", "depositos", "referencia", "sap"} <= set(c)
        assert len(c["totais_status"]) == len(c["status"]) == 4
    assert processar.escrever_painel_diretoria(dados) == p


def test_painel_diretoria_so_agregados(tmp_path, regras):
    dados, _ = _processa(tmp_path, regras)
    txt = (dados / "publicado" / "painel_diretoria.json").read_text("utf-8")
    for n in ("P0001", "L0001", "CLIENTE TESTE", "BRASPRESS", "SPRINGER"):
        assert n not in txt
    def chaves(o):
        if isinstance(o, dict):
            for k, v in o.items():
                yield k
                yield from chaves(v)
        elif isinstance(o, list):
            for v in o:
                yield from chaves(v)
    for k in chaves(json.loads(txt)):
        assert not any(x in k.lower() for x in PROIBIDAS), k


def test_totais_batem_com_acompanhamento(tmp_path, regras):
    dados, dash = _processa(tmp_path, regras)
    ac = dash["acompanhamento"]
    ci = {c: i for i, c in enumerate(ac["cols"])}
    for c in _pub(dados)["canais"]:
        rows = [r for r in ac["rows"] if r[ci["Canal"]] == c["canal"]]
        assert c["total"] == sum(r[ci["pedidos"]] for r in rows) == sum(c["totais_status"])
        assert c["total"] == sum(sum(l["v"]) for l in c["linhas"])
        por_st = [sum(r[ci["pedidos"]] for r in rows if r[ci["status"]] == s) for s in c["status"]]
        assert por_st == c["totais_status"]
    assert sum(c["total"] for c in _pub(dados)["canais"]) > 0


def test_faturados_sao_descontados(tmp_path, regras):
    linhas = [linha("P1", cad="29/11/2026 08:00:00"),
              linha("P2", status="FATURADO", cad="20/11/2026 08:00:00", fat="30/11/2026 08:00:00")]
    dados, dash = _processa(tmp_path, regras, linhas)
    ac = dash["acompanhamento"]
    ci = {c: i for i, c in enumerate(ac["cols"])}
    assert any(r[ci["status"]].startswith("5.") for r in ac["rows"])         # o cockpit completo não muda
    ecom = _pub(dados)["canais"][0]
    assert not any(s.startswith("5.") for s in ecom["status"])
    assert ecom["total"] == 1 and [l["d"] for l in ecom["linhas"]] == ["2026-11-29"]   # dia só com faturado some


def test_canal_sem_pedidos_em_aberto(tmp_path, regras):
    dados, _ = _processa(tmp_path, regras, [linha("P1")])         # só E-COMMERCE
    p = {c["canal"]: c for c in _pub(dados)["canais"]}
    assert p["LOJAS"]["total"] == 0 and p["LOJAS"]["linhas"] == [] and p["GARANTIA"]["total"] == 0


def test_sem_sap_sap_null(tmp_path, regras):
    dados, _ = _processa(tmp_path, regras)
    assert not (dados / "publicado" / "sap.json").exists()
    assert all(c["sap"] is None for c in _pub(dados)["canais"])


def test_com_sap_traz_so_contagens(tmp_path, regras):
    dados, _ = _processa(tmp_path, regras)
    w = wms(regras, _linhas())
    sap = sap_de(regras, [zl("8000000003", canal="40"), zl("8000000004", canal="40"), zl("8000000005", canal="19")], w=w)
    processar.salvar_json(sap, dados / "publicado" / "sap.json")
    p = {c["canal"]: c for c in processar.escrever_painel_diretoria(dados)["canais"]}
    assert p["LOJAS"]["sap"] == {"pend": 2, "bloq": 0} and p["GARANTIA"]["sap"] == {"pend": 1, "bloq": 0}
    assert p["E-COMMERCE"]["sap"] == {"pend": 0, "bloq": 0}
    assert "8000000003" not in (dados / "publicado" / "painel_diretoria.json").read_text("utf-8")


def test_sem_dashboard_nao_escreve(tmp_path):
    assert processar.escrever_painel_diretoria(tmp_path / "data") is None


def test_status_inesperado_e_ignorado(tmp_path, regras):
    dados, _ = _processa(tmp_path, regras)
    arq = dados / "publicado" / "dashboard.json"
    d = json.loads(arq.read_text("utf-8"))
    ci = {c: i for i, c in enumerate(d["acompanhamento"]["cols"])}
    estranha = list(d["acompanhamento"]["rows"][0])
    estranha[ci["status"]] = "9. Etapa nova"
    d["acompanhamento"]["rows"].append(estranha)
    arq.write_text(json.dumps(d), "utf-8")
    p = processar.escrever_painel_diretoria(dados)
    assert sum(c["total"] for c in p["canais"]) == sum(
        r[ci["pedidos"]] for r in d["acompanhamento"]["rows"][:-1])


def test_pagina_consulta_o_proprio_json_e_nao_o_versao():
    js = (RAIZ / "site" / "assets" / "dashboard.js").read_text("utf-8")
    assert "painel_diretoria.json" in js and "versao.json" not in js     # mudança só de SAP também atualiza
    assert "setInterval" in js and "60000" in js and "document.hidden" in js

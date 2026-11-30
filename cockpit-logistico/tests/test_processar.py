import gzip
import json
import sys

from conftest import RAIZ, csv_bytes, linha

sys.path.insert(0, str(RAIZ / "pipeline"))
import processar  # noqa: E402


def _historico(dados, pasta, linhas):
    p = dados / "historico" / pasta
    p.mkdir(parents=True)
    (p / "bruta.csv.gz").write_bytes(gzip.compress(csv_bytes(linhas)))


def test_reprocessar_tudo_refaz_todas_as_bases_com_regras_atuais(tmp_path, regras):
    dados = tmp_path / "data"
    _historico(dados, "2026-11-29/1859__Exportacao_1795989554551",
               [linha("1", status="IMPORTADO"), linha("2", status="AG. SEPARAÇÃO")])
    _historico(dados, "2026-11-30/1132__Exportacao_1796049121711",
               [linha("1", status="AG. FORMAÇÃO DE ROMANEIO/ONDA")])
    processar.reprocessar_tudo(dados, regras)

    idx = json.loads((dados / "publicado" / "historico.json").read_text("utf-8"))
    assert [h["data_extracao"][:16] for h in idx] == ["2026-11-29T18:59", "2026-11-30T11:32"]
    pub = json.loads((dados / "publicado" / "dashboard.json").read_text("utf-8"))
    assert pub["meta"]["data_extracao"].startswith("2026-11-30T11:32")
    assert pub["qualidade"]["status_nao_mapeados"] == {}


def test_publicacao_compara_com_a_base_anterior_do_historico(tmp_path, regras):
    dados = tmp_path / "data"
    entrada = tmp_path / "entrada"
    entrada.mkdir()
    (entrada / "Exportacao_1795989554551.csv").write_bytes(csv_bytes([linha("1"), linha("2")]))
    (entrada / "Exportacao_1796049121711.csv").write_bytes(
        csv_bytes([linha("1", status="AG. SEPARAÇÃO", onda="29/11/2026 20:00:00"), linha("3")]))
    processar.processar_arquivo(entrada / "Exportacao_1795989554551.csv", regras, dados)
    dash = processar.processar_arquivo(entrada / "Exportacao_1796049121711.csv", regras, dados)
    assert dash["comparativo"]["base_anterior"].startswith("2026-11-29T18:59")
    pub = json.loads((dados / "publicado" / "dashboard.json").read_text("utf-8"))
    assert pub["comparativo"] is not None


def test_primeira_base_do_historico_sem_comparativo(tmp_path, regras):
    dados = tmp_path / "data"
    arq = tmp_path / "Exportacao_1795989554551.csv"
    arq.write_bytes(csv_bytes([linha("1")]))
    assert processar.processar_arquivo(arq, regras, dados)["comparativo"] is None


def test_gzip_do_historico_e_deterministico(tmp_path, regras):
    import hashlib, time
    dados = tmp_path / "data"
    _historico(dados, "2026-11-30/1132__Exportacao_1796049121711", [linha("1")])
    processar.reprocessar_tudo(dados, regras)
    pasta = next((dados / "historico").glob("*/*"))
    h1 = {p.name: hashlib.md5(p.read_bytes()).hexdigest() for p in pasta.glob("*.gz")}
    time.sleep(1.1)
    processar.reprocessar_tudo(dados, regras)
    h2 = {p.name: hashlib.md5(p.read_bytes()).hexdigest() for p in pasta.glob("*.gz")}
    assert h1 == h2 and len(h1) == 2

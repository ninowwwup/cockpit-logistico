"""Pipeline: arquivo ruim não trava, base parcial não substitui o painel, reprocesso por hash, versão do site."""
import gzip
import json
import sys

import pytest

from conftest import RAIZ, csv_bytes, linha

sys.path.insert(0, str(RAIZ / "pipeline"))
import processar  # noqa: E402

DIA1, DIA2 = "Exportacao_1796049121711.csv", "Exportacao_1796135521711.csv"   # 30/11 11:32 e 01/12 11:32


def _base(n, pref="P"):
    return csv_bytes([linha(f"{pref}{i:05d}", cad="29/11/2026 08:00:00") for i in range(n)])


def _meta(dados):
    return json.loads((dados / "publicado" / "dashboard.json").read_text("utf-8"))["meta"]


def _roda(monkeypatch, tmp_path, *args):
    monkeypatch.setattr(sys, "argv", ["processar.py", "--entrada", str(tmp_path / "entrada"), "--dados",
                                      str(tmp_path / "data"), *args])
    with pytest.raises(SystemExit) as e:
        processar.main()
    return e.value.code


def test_arquivo_ruim_e_rejeitado_sem_travar_o_resto(tmp_path, monkeypatch, capsys):
    entrada = tmp_path / "entrada"
    entrada.mkdir()
    (entrada / "SAP_lixo.csv").write_text("Remessa;Cliente\n1;FULANO DE TAL SECRETO\n", encoding="utf-8")
    (entrada / DIA1).write_bytes(_base(5))
    assert _roda(monkeypatch, tmp_path) == 0
    dados = tmp_path / "data"
    assert not list(entrada.glob("*"))                                        # nada fica na entrada (nem a crua ruim)
    assert (dados / "publicado" / "dashboard.json").exists()                  # a base boa foi publicada
    log = json.loads((dados / "rejeitados" / "log.json").read_text("utf-8"))
    assert len(log) == 1 and log[0]["arquivo"] == "SAP_lixo.csv" and log[0]["motivo"]
    meta = _meta(dados)
    assert [r["arquivo"] for r in meta["rejeitados"]] == ["SAP_lixo.csv"]
    # nenhum dado do arquivo rejeitado vai para o git
    assert [p.name for p in (dados / "rejeitados").rglob("*") if p.is_file()] == ["log.json"]
    for p in dados.rglob("*"):
        if p.is_file():
            b = p.read_bytes()
            assert b"FULANO" not in (gzip.decompress(b) if p.suffix == ".gz" else b)


def test_reprocessar_continua_se_uma_base_do_historico_falha(tmp_path, regras):
    dados = tmp_path / "data"
    for pasta, conteudo in (("2026-11-29/1859__Exportacao_1795989554551", _base(3)),
                            ("2026-11-30/1132__Exportacao_1796049121711", b"nada;util\n1;2\n")):
        p = dados / "historico" / pasta
        p.mkdir(parents=True)
        (p / "bruta.csv.gz").write_bytes(gzip.compress(conteudo))
    erros = []
    assert processar.reprocessar_tudo(dados, regras, erros) == 2
    assert len(erros) == 1 and erros[0][0].startswith("1132__")
    assert _meta(dados)["data_extracao"].startswith("2026-11-29T18:59")      # a boa foi publicada
    assert json.loads((dados / "rejeitados" / "log.json").read_text("utf-8"))[0]["arquivo"].startswith("reprocessar_")


def test_base_parcial_fica_no_historico_mas_nao_troca_o_painel(tmp_path, regras):
    dados = tmp_path / "data"
    for nome, n in ((DIA1, 300), (DIA2, 40)):
        arq = tmp_path / nome
        arq.write_bytes(_base(n))
        processar.processar_arquivo(arq, regras, dados)
    assert _meta(dados)["data_extracao"].startswith("2026-11-30")             # continua a base anterior
    assert len(list((dados / "historico").glob("*/*/dashboard.json"))) == 2   # a parcial foi guardada
    idx = json.loads((dados / "publicado" / "historico.json").read_text("utf-8"))
    assert idx[-1]["parcial"]["linhas"] == 40 and idx[-1]["parcial"]["linhas_anterior"] == 300
    processar.aplicar_avisos(dados)
    bp = _meta(dados)["base_parcial"]
    assert bp["linhas"] == 40 and "300" in bp["motivo"] and bp["recebida_em"]


def test_base_parcial_pode_ser_aceita_e_base_normal_limpa_o_aviso(tmp_path, regras):
    dados = tmp_path / "data"
    a, b, c = tmp_path / DIA1, tmp_path / DIA2, tmp_path / "Exportacao_1796221921711.csv"
    a.write_bytes(_base(300)); b.write_bytes(_base(40)); c.write_bytes(_base(290))
    processar.processar_arquivo(a, regras, dados)
    processar.processar_arquivo(b, regras, dados)
    processar.aplicar_avisos(dados)
    assert "base_parcial" in _meta(dados)
    processar.processar_arquivo(c, regras, dados)                              # base normal depois: volta ao normal
    processar.aplicar_avisos(dados)
    assert "base_parcial" not in _meta(dados) and _meta(dados)["data_extracao"].startswith("2026-12-02")
    d2 = tmp_path / "d2"
    processar.processar_arquivo(a, regras, d2)
    processar.processar_arquivo(b, regras, d2, aceitar_parcial=True)
    assert _meta(d2)["data_extracao"].startswith("2026-12-01")


def test_janela_movel_do_wms_nao_e_base_parcial(tmp_path, regras):
    # O WMS exporta uma janela que anda todo dia: a base de dias depois começa bem depois e é normal.
    dados = tmp_path / "data"
    antiga = csv_bytes([linha(f"A{i}", cad="20/11/2026 08:00:00") for i in range(5)])
    nova = csv_bytes([linha(f"B{i}", cad="01/12/2026 08:00:00") for i in range(5)])
    (tmp_path / DIA1).write_bytes(antiga)
    (tmp_path / DIA2).write_bytes(nova)
    processar.processar_arquivo(tmp_path / DIA1, regras, dados)
    processar.processar_arquivo(tmp_path / DIA2, regras, dados)
    assert _meta(dados)["data_extracao"].startswith("2026-12-01")
    assert "parcial" not in json.loads((dados / "publicado" / "historico.json").read_text("utf-8"))[-1]


def test_sanidade_pode_ser_desligada(tmp_path, regras):
    regras = {**regras, "sanidade_base": {"ativa": False}}
    dados = tmp_path / "data"
    for nome, n in ((DIA1, 300), (DIA2, 40)):
        (tmp_path / nome).write_bytes(_base(n))
        processar.processar_arquivo(tmp_path / nome, regras, dados)
    assert _meta(dados)["data_extracao"].startswith("2026-12-01")


def test_reprocessar_so_quando_regras_ou_pipeline_mudaram(tmp_path, regras):
    dados = tmp_path / "data"
    (tmp_path / DIA1).write_bytes(_base(5))
    processar.processar_arquivo(tmp_path / DIA1, regras, dados)
    assert _meta(dados)["hash_pipeline"] == processar.assinatura_pipeline()
    assert not processar.precisa_reprocessar(dados, regras)
    assert processar.precisa_reprocessar(dados, {**regras, "versao_regras": "outra"})
    arq = dados / "publicado" / "dashboard.json"
    d = json.loads(arq.read_text("utf-8"))
    d["meta"]["hash_pipeline"] = "0000"
    arq.write_text(json.dumps(d), "utf-8")
    assert processar.precisa_reprocessar(dados, regras)
    d["meta"].pop("hash_pipeline")                                              # publicado antigo, sem o hash
    arq.write_text(json.dumps(d), "utf-8")
    assert processar.precisa_reprocessar(dados, regras)


def test_assinatura_ignora_quebra_de_linha_do_windows(tmp_path, monkeypatch):
    def monta(eol):
        r = tmp_path / ("r" + eol.hex())
        (r / "pipeline").mkdir(parents=True)
        (r / "config").mkdir()
        (r / "pipeline" / "a.py").write_bytes(b"x = 1" + eol + b"y = 2" + eol)
        (r / "config" / "regras.json").write_bytes(b"{" + eol + b"}" + eol)
        monkeypatch.setattr(processar, "RAIZ", r)
        return processar.assinatura_pipeline()
    lf, crlf = monta(bytes([10])), monta(bytes([13, 10]))
    assert lf == crlf
    (tmp_path / "r0a" / "pipeline" / "a.py").write_bytes(b"x = 9")
    monkeypatch.setattr(processar, "RAIZ", tmp_path / "r0a")
    assert processar.assinatura_pipeline() != lf


def test_versao_do_site_nao_depende_dos_dados_e_vai_nas_urls(tmp_path, regras):
    d1, d2 = tmp_path / "d1", tmp_path / "d2"
    (tmp_path / DIA1).write_bytes(_base(5))
    processar.processar_arquivo(tmp_path / DIA1, regras, d1)
    (tmp_path / DIA2).write_bytes(_base(7))
    processar.processar_arquivo(tmp_path / DIA2, regras, d1)
    s1, s2 = tmp_path / "s1", tmp_path / "s2"
    processar.build_site(s1, d1)
    processar.build_site(s2, d2)                                               # sem dados nenhum
    sw1, sw2 = (s1 / "sw.js").read_text("utf-8"), (s2 / "sw.js").read_text("utf-8")
    assert sw1 == sw2 and "__VERSAO__" not in sw1                              # dado novo não muda a versão
    v = processar.versao_site()
    assert f'const VERSAO = "{v}"' in sw1
    html = (s1 / "index.html").read_text("utf-8")
    for a in ("assets/app.css", "assets/app.js", "assets/equipe.js"):
        assert f'"{a}?v={v}"' in html
    assert (s1 / "data" / "dashboard.json").exists() and not (s2 / "data").exists()

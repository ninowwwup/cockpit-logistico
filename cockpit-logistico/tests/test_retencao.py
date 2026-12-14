"""Retenção automática do histórico: pastas completas por 7 dias, linha de KPIs no índice por 90 dias."""
import gzip
import json
import sys
from datetime import datetime

from conftest import RAIZ, csv_bytes, linha

sys.path.insert(0, str(RAIZ / "pipeline"))
import processar  # noqa: E402

AGORA = datetime(2026, 12, 9, 18, 0)
# Exportacao_<epoch ms>: 1795989554551 = 29/11/2026 18:59 (10 dias antes de AGORA); +9 dias = 08/12 18:59 (1 dia)
EPOCH_10D = 1795989554551
EPOCH_1D = EPOCH_10D + 9 * 86400000


def _base(tmp_path, regras, dados, epoch, pedidos=("1",)):
    arq = tmp_path / f"Exportacao_{epoch}.csv"
    arq.write_bytes(csv_bytes([linha(p) for p in pedidos]))
    return processar.processar_arquivo(arq, regras, dados)


def _pasta(dados, sub, rel, meta=None, dash=None):
    p = dados / sub / rel
    p.mkdir(parents=True)
    (p / "tratada.csv.gz").write_bytes(gzip.compress(b"x"))
    if meta is not None:
        (p / "meta.json").write_text(json.dumps(meta), "utf-8")
    if dash is not None:
        (p / "dashboard.json").write_text(json.dumps(dash), "utf-8")
    return p


def _idx(dados, nome):
    return json.loads((dados / "publicado" / nome).read_text("utf-8"))


def test_regras_tem_retencao(regras):
    assert regras["retencao_historico"] == {"dias_bases_completas": 7, "dias_indice_kpis": 90}


def test_apaga_pastas_antigas(tmp_path, regras):
    dados = tmp_path / "data"
    _base(tmp_path, regras, dados, EPOCH_10D)
    _base(tmp_path, regras, dados, EPOCH_1D)
    apagado = processar.aplicar_retencao(dados, regras, AGORA)
    pastas = sorted(p.relative_to(dados / "historico").as_posix() for p in (dados / "historico").glob("*/*"))
    assert pastas == [f"2026-12-08/1859__Exportacao_{EPOCH_1D}"]
    assert not (dados / "historico" / "2026-11-29").exists()          # pasta de data vazia some junto
    assert apagado["historico"] == 1


def test_indice_mantem_kpis(tmp_path, regras):
    dados = tmp_path / "data"
    _base(tmp_path, regras, dados, EPOCH_10D)
    _base(tmp_path, regras, dados, EPOCH_1D)
    idx = _idx(dados, "historico.json")
    velha = dict(idx[0], data_extracao="2026-08-31T10:00:00", pasta="data/historico/2026-08-31/1000__Exportacao_x")
    (dados / "publicado" / "historico.json").write_text(json.dumps([velha] + idx), "utf-8")

    apagado = processar.aplicar_retencao(dados, regras, AGORA)
    ext = [h["data_extracao"][:16] for h in _idx(dados, "historico.json")]
    assert ext == ["2026-11-29T18:59", "2026-12-08T18:59"]             # 10 dias fica (sem a pasta); 100 dias sai
    assert apagado["indice_kpis"] == 1


def test_mantem_ultima_de_cada_tipo(tmp_path, regras):
    dados = tmp_path / "data"
    cub = _pasta(dados, "historico_cubagem", "2026-11-19/1000__Cubagem_1",
                 meta={"arquivo": "c", "data_extracao": "2026-11-19T10:00:00"})
    zsd_velha = _pasta(dados, "historico_sap", "2026-11-14/1000__SAP_ZSD042_1",
                       meta={"tipo": "zsd042", "data_extracao": "2026-11-14T10:00:00"})
    zsd = _pasta(dados, "historico_sap", "2026-11-19/1000__SAP_ZSD042_2",
                 meta={"tipo": "zsd042", "data_extracao": "2026-11-19T10:00:00"})
    vl = _pasta(dados, "historico_sap", "2026-11-19/0900__SAP_VL06O_1",
                meta={"tipo": "vl06o", "data_extracao": "2026-11-19T09:00:00"})
    wms = _pasta(dados, "historico", "2026-11-19/0800__Exportacao_1",
                 dash={"meta": {"data_extracao": "2026-11-19T08:00:00"}})

    apagado = processar.aplicar_retencao(dados, regras, AGORA)
    assert cub.exists() and zsd.exists() and vl.exists() and wms.exists()   # o cruzamento não some
    assert not zsd_velha.exists() and not zsd_velha.parent.exists()
    assert apagado["historico_sap"] == 1 and apagado["historico_cubagem"] == 0 and apagado["historico"] == 0


def test_nunca_apaga_publicada(tmp_path, regras):
    dados = tmp_path / "data"
    publicada = _pasta(dados, "historico", "2026-11-29/1000__Exportacao_A",
                       dash={"meta": {"data_extracao": "2026-11-29T10:00:00"}})
    mais_nova = _pasta(dados, "historico", "2026-12-01/1000__Exportacao_B",
                       dash={"meta": {"data_extracao": "2026-12-01T10:00:00"}})
    velha = _pasta(dados, "historico", "2026-11-27/1000__Exportacao_C",
                   dash={"meta": {"data_extracao": "2026-11-27T10:00:00"}})
    (dados / "publicado").mkdir()
    (dados / "publicado" / "dashboard.json").write_text(
        json.dumps({"meta": {"data_extracao": "2026-11-29T10:00:00"}}), "utf-8")

    processar.aplicar_retencao(dados, regras, AGORA)
    assert publicada.exists() and mais_nova.exists() and not velha.exists()


def test_base_nova_depois_da_retencao_compara_com_a_retida(tmp_path, regras):
    dados = tmp_path / "data"
    _base(tmp_path, regras, dados, EPOCH_10D)
    _base(tmp_path, regras, dados, EPOCH_1D)
    processar.aplicar_retencao(dados, regras, AGORA)
    dash = _base(tmp_path, regras, dados, EPOCH_1D + 3600000, pedidos=("1", "2"))
    assert dash["comparativo"]["base_anterior"].startswith("2026-12-08T18:59")


def test_reprocessar_tudo_mantem_kpis_sem_pasta(tmp_path, regras):
    dados = tmp_path / "data"
    _base(tmp_path, regras, dados, EPOCH_10D)
    _base(tmp_path, regras, dados, EPOCH_1D)
    processar.aplicar_retencao(dados, regras, AGORA)
    processar.reprocessar_tudo(dados, regras)
    ext = [h["data_extracao"][:16] for h in _idx(dados, "historico.json")]
    assert ext == ["2026-11-29T18:59", "2026-12-08T18:59"]             # a linha da base apagada continua


def test_sem_dados_nao_quebra(tmp_path, regras):
    apagado = processar.aplicar_retencao(tmp_path / "data", regras, AGORA)
    assert sum(apagado.values()) == 0

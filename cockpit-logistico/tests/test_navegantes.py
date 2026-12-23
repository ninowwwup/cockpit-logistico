"""Navegantes (CD B127): motor separado (navegantes/), isolado de Minas Gerais. Fixtures 100% sintéticas."""
import gzip
import json
import shutil
import sys
from datetime import datetime

import pytest

from conftest import RAIZ, csv_bytes, linha

sys.path.insert(0, str(RAIZ / "navegantes"))
import cockpit  # noqa: E402
import navegantes as nv  # noqa: E402
import processar  # noqa: E402
import processar_nvt  # noqa: E402

REGRAS = (RAIZ / "navegantes" / "regras.json").read_text("utf-8")
TRANSP = "BRASPRESS TRANSPORTES URGENTES LTDA"
SEGREDOS = ("CLIENTE SIGILOSO", "CIDADE SIGILOSA", "990011", "770022", "660033", "550044")


def ms(dia, hora="12:00"):
    return int(datetime.fromisoformat(f"2026-12-{dia:02d}T{hora}:00").replace(tzinfo=cockpit.TZ_BR).timestamp()) * 1000


def z42(*remessas, centro="B127", transp=None):
    """remessas: número, ou (número, transportadora)."""
    cab = ("Remessa;Tipo doc.vendas;Criado em;Data de criação;Hora da criação;Preço crédito;Nome;Nome;Material;"
           "Qtd.remessa;Documento referência;Incoterms;Região;Centro;Depósito;Canal distribuição;Tipo de Lista")
    linhas = [cab]
    for r in remessas:
        rem, t = r if isinstance(r, tuple) else (r, transp or TRANSP)
        linhas.append(f"{rem};ZV;10.12.2026;10.12.2026;08:00:00;1.234,56;CLIENTE SIGILOSO;{t};MAT1;2;990011;CIF;SC;"
                      f"{centro};B110;24;Liberadas")
    linhas.append(";;;;;9.999,00;;;;99;;;;;;;")          # linha de total
    return "\n".join(linhas).encode("cp1252")


def z39(*notas, centro="B127"):
    """notas: (remessa, nº da DT[, dia da emissão])."""
    cab = ("Loc. Exp.;Centro;Doc. Exped.;Nota Fiscal;Nº da DT;Hora de emissão NF-e;DT Emissão;Valor;Nome Cliente;"
           "Nome do Agente de Frete;DT Doc. Exped.;Depós.;Cliente;Qtd. Volumes;UF Destino;Nº documento;Cidade Destino;Doc. vendas")
    linhas = [cab]
    for rem, dt, *dia in notas:
        d = f"2026-12-{(dia or [11])[0]:02d}"
        linhas.append(f"B079;{centro};{rem};770022;{dt};09:30:00;{d};1367.4;CLIENTE SIGILOSO;{TRANSP};{d};B149;"
                      f"550044;3;SP;660033;CIDADE SIGILOSA;550044")
    linhas.append(";;;;;;;999999;;;;;;99;;;;")
    return "\n".join(linhas).encode("utf-8-sig")


def enviar(dados, conteudo, tipo, dia, hora="12:00"):
    ent = dados / "navegantes" / "entrada"
    ent.mkdir(parents=True, exist_ok=True)
    (ent / f"NVT_{tipo}_{ms(dia, hora)}.csv.gz").write_bytes(gzip.compress(conteudo))


def rodar(dados):
    erros = processar.processar_navegantes(dados)
    arq = dados / "publicado" / "navegantes.json"
    return erros, (json.loads(arq.read_text("utf-8")) if arq.exists() else None)


def por_status(d):
    return [sum(r[0] == i for r in d["linhas"]["rows"]) for i in range(2)]


def abertas(d):
    return {r[0] for r in d["abertos"]["rows"]}


def test_status_e_total_ignorado(tmp_path):
    enviar(tmp_path, z42(1, 2, 3), "ZSD042", 12)
    enviar(tmp_path, z39((3, "185739"), (4, "0000"), (5, "")), "ZSD039", 12)
    _, d = rodar(tmp_path)
    assert d["status"] == ["1. Em Operação", "2. Faturado"]
    assert por_status(d) == [2, 3] and abertas(d) == {"1", "2"}   # nota vence a foto, com ou sem lestra
    ci = {c: i for i, c in enumerate(d["linhas"]["cols"])}
    fat = d["linhas"]["rows"][-1]
    assert "lestra" not in ci and fat[ci["valor"]] == 1367.4 and fat[ci["volumes"]] == 3 and fat[ci["hora_nf"]] == "09:30"
    ab = d["linhas"]["rows"][0]
    assert ab[ci["data"]] == "2026-12-10" and ab[ci["data_nf"]] is None and ab[ci["valor"]] == 1234.56 and ab[ci["volumes"]] == 2
    assert d["materiais"]["rows"] == [["MAT1", "2026-12-10", "B110", TRANSP, "SC", 4]]
    assert d["meta"]["zsd042"]["remessas"] == 3 and d["meta"]["zsd039"]["notas"] == 3 and d["avisos"] == []


def test_base_antiga_nao_apaga_lestra_e_foto_antiga_nao_substitui(tmp_path):
    enviar(tmp_path, z39((4, "185739")), "ZSD039", 12)
    enviar(tmp_path, z42(1, 2), "ZSD042", 12)
    rodar(tmp_path)
    enviar(tmp_path, z39((4, "0"), (6, "0", 9)), "ZSD039", 11)
    enviar(tmp_path, z42(8), "ZSD042", 11)
    _, d = rodar(tmp_path)
    assert por_status(d) == [2, 2] and abertas(d) == {"1", "2"}
    notas = nv.ler_estado((tmp_path / "publicado" / "navegantes_notas.csv.gz").read_bytes(), nv.COLS_NOTAS)
    assert dict(zip(notas["remessa"], notas["lestra"])) == {"4": "185739", "6": ""}      # segue guardada no estado
    assert d["meta"]["zsd042"]["data_extracao"] == d["meta"]["zsd039"]["data_extracao"] == "2026-12-12T12:00:00"


def test_em_transicao(tmp_path):
    enviar(tmp_path, z42(1, 2, 3, (9, "O PROPRIO")), "ZSD042", 11)
    rodar(tmp_path)
    enviar(tmp_path, z42(1), "ZSD042", 12)
    _, d = rodar(tmp_path)
    assert d["em_transicao"] == {"qtd": 2, "remessas": ["2", "3"]} and por_status(d) == [1, 0]
    assert d["excluidas"]["transferencias"] == 0          # O PROPRIO que sumiu não vira "em transição"
    enviar(tmp_path, z39((2, "55")), "ZSD039", 12, "13:00")           # apareceu na nota
    enviar(tmp_path, z42(1, 3), "ZSD042", 12, "13:00")                # voltou para a foto
    _, d = rodar(tmp_path)
    assert d["em_transicao"]["qtd"] == 0 and por_status(d) == [2, 1]
    enviar(tmp_path, z42(1), "ZSD042", 13)
    rodar(tmp_path)
    enviar(tmp_path, z42(1), "ZSD042", 21)                            # venceu (7 dias)
    _, d = rodar(tmp_path)
    assert d["em_transicao"]["qtd"] == 0


def test_transferencias_fora_dos_totais(tmp_path):
    enviar(tmp_path, z42(1, (2, "O PROPRIO"), (2, "O PROPRIO")), "ZSD042", 12)
    _, d = rodar(tmp_path)
    assert por_status(d) == [1, 0] and d["excluidas"]["transferencias"] == 1
    assert "O PROPRIO" not in d["dic"]["transportadora"]
    assert any("Falta a base ZSD039" in a for a in d["avisos"])


@pytest.mark.parametrize("conteudo,trecho", [
    (z42(1, centro="B180"), "centro B180, não de Navegantes (B127)"),
    (z39((1, "0"), centro="B124"), "centro B124"),
    (z42(), "nenhuma linha"),
    (b"Remessa;Tipo de Lista;Canal distribui\xc3\xa7\xc3\xa3o\n1;x;24\n", "Faltam colunas"),
    (b"a;b\n1;2\n", "não é a ZSD042"),
])
def test_validacao(conteudo, trecho):
    with pytest.raises(ValueError, match=trecho.replace("(", r"\(").replace(")", r"\)")):
        nv.preparar(conteudo, "x.csv", json.loads(REGRAS))


@pytest.mark.parametrize("conteudo,esperado", [(z42(1), "sap_zsd042"), (z39((1, "0")), "sap_zsd042"),
                                               (z39((1, "0")), "base")])
def test_trava_em_mg(tmp_path, regras, conteudo, esperado):
    assert cockpit.validar_tipo(conteudo, "x.csv", esperado)[1] == cockpit.MSG_NAVEGANTES
    (tmp_path / "x.csv").write_bytes(conteudo)
    with pytest.raises(ValueError, match="aba Navegantes"):
        processar.processar_arquivo(tmp_path / "x.csv", regras, tmp_path / "data")
    assert not (tmp_path / "data").exists()


def test_mg_aceita_zsd042_mista_e_vl06o_com_b127():
    mista = z42(1) + b"\n2;ZV;;10.12.2026;;0;C;T;M;1;;;SC;B125;B110;24;Liberadas"
    assert cockpit.validar_tipo(mista, "x.csv", "sap_zsd042") == ("sap_zsd042", None)
    vl = "Remessa;St.mov.mercadorias;Centro\n1;A;B127\n".encode()
    assert cockpit.validar_tipo(vl, "x.csv", "sap_vl06o") == ("sap_vl06o", None)


def test_navegador_igual_a_action_e_privacidade(tmp_path):
    arqs = [(z42(1, 2), "ZSD042.csv", "2026-12-12T16:30:00"), (z39((3, "185739"), (4, "0")), "ZSD039.csv", "2026-12-12T16:30:00")]
    web = json.loads(nv.rodar_navegador(arqs, None, None, REGRAS, None))
    for e in web["envios"]:
        assert not any(s in e["csv"] for s in SEGREDOS)
        ent = tmp_path / "navegantes" / "entrada"
        ent.mkdir(parents=True, exist_ok=True)
        (ent / (e["nome"] + ".gz")).write_bytes(gzip.compress(e["csv"].encode("utf-8")))
    _, d = rodar(tmp_path)
    d["meta"].pop("hash_motor")
    d["meta"]["processado_em"] = web["dash"]["meta"]["processado_em"]
    assert d == web["dash"]
    gerados = [p for p in tmp_path.rglob("*") if p.is_file()]
    assert len(gerados) >= 9
    for p in gerados:
        b = p.read_bytes()
        txt = (gzip.decompress(b) if p.suffix == ".gz" else b).decode("utf-8-sig")
        assert not any(s in txt for s in SEGREDOS), p
    assert "185739" not in (tmp_path / "publicado" / "navegantes.json").read_text("utf-8")   # lestra anônima
    # prévia com o estado publicado: nada se perde
    pub = tmp_path / "publicado"
    web2 = json.loads(nv.rodar_navegador([(z42(1), "a.csv", "2026-12-13T08:00:00")],
                                         (pub / "navegantes_notas.csv.gz").read_bytes(),
                                         (pub / "navegantes_pendentes.csv.gz").read_bytes(), REGRAS,
                                         json.dumps(d["meta"])))
    assert por_status(web2["dash"]) == [1, 2] and web2["dash"]["em_transicao"]["remessas"] == ["2"]


def test_painel_faturado_so_7_dias(tmp_path):
    enviar(tmp_path, z39((1, "10", 14), (2, "11", 13), (3, "0", 1), (4, "0", 19)), "ZSD039", 20)
    enviar(tmp_path, z42(5), "ZSD042", 20, "15:00")
    rodar(tmp_path)
    p = json.loads((tmp_path / "publicado" / "painel_navegantes.json").read_text("utf-8"))
    assert p["totais_status"] == [1, 2] and p["total"] == 3 and p["operacao_antigas"] == 1
    assert [l["d"] for l in p["linhas"]] == ["2026-12-10", "2026-12-14", "2026-12-19"]
    assert p["volumes"] == [2, 6] and p["dias_faturado"] == 7 and len(p["avisos"]) == 1     # bases 3 h distantes
    assert "remessas" not in json.dumps({k: v for k, v in p.items() if k != "meta"})


def test_determinismo_e_hash(tmp_path, monkeypatch):
    rodar(tmp_path)
    assert not (tmp_path / "publicado").exists()                     # sem base, nada é gerado
    enviar(tmp_path, z42(1), "ZSD042", 12)
    rodar(tmp_path)
    foto = lambda: {p.name: p.read_bytes() for p in (tmp_path / "publicado").iterdir()}  # noqa: E731
    antes = foto()
    rodar(tmp_path)
    assert foto() == antes
    monkeypatch.setattr(processar_nvt, "hash_motor", lambda *a: "outro")
    _, d = rodar(tmp_path)
    assert d["meta"]["hash_motor"] == "outro" and foto()["navegantes_pendentes.csv.gz"] == antes["navegantes_pendentes.csv.gz"]


def test_falhas_isoladas(tmp_path, regras, monkeypatch):
    dados = tmp_path / "data"
    (dados / "entrada").mkdir(parents=True)
    (dados / "entrada" / "Exportacao_1796049121711.csv").write_bytes(csv_bytes([linha("P1")]))
    (dados / "entrada" / "lixo.csv").write_text("a;b\n1;2\n")
    enviar(dados, z42(1, centro="B180"), "ZSD042", 12)
    enviar(dados, z39((1, "0")), "ZSD039", 12)
    args = ["processar.py", "--dados", str(dados), "--entrada", str(dados / "entrada")]
    monkeypatch.setattr(sys, "argv", args)
    with pytest.raises(SystemExit) as fim:
        processar.main()
    assert fim.value.code == 0
    pub = dados / "publicado"
    assert (pub / "dashboard.json").exists() and (pub / "navegantes.json").exists()
    log = json.loads((dados / "rejeitados" / "log.json").read_text("utf-8"))
    assert len(log) == 2 and not list((dados / "navegantes" / "entrada").iterdir())

    # o motor de Navegantes quebrado não impede MG
    monkeypatch.setattr(processar_nvt, "processar", lambda *a, **k: 1 / 0)
    (dados / "entrada" / "Exportacao_1796135521711.csv").write_bytes(csv_bytes([linha("P2")]))
    with pytest.raises(SystemExit) as fim:
        processar.main()
    assert fim.value.code == 0 and not list((dados / "entrada").iterdir())


def test_mudar_navegantes_nao_reprocessa_mg(tmp_path, monkeypatch):
    for d in ("pipeline", "config", "navegantes", "site"):
        shutil.copytree(RAIZ / d, tmp_path / d, ignore=shutil.ignore_patterns("__pycache__"))
    monkeypatch.setattr(processar, "RAIZ", tmp_path)
    antes = processar.assinatura_pipeline(), processar.versao_site()
    (tmp_path / "navegantes" / "regras.json").write_text("{}", "utf-8")
    assert processar.assinatura_pipeline() == antes[0] and processar.versao_site() != antes[1]


def test_build_site_leva_o_motor(tmp_path):
    processar.build_site(tmp_path / "site", tmp_path / "data")
    assert (tmp_path / "site" / "py" / "navegantes.py").exists()
    assert json.loads((tmp_path / "site" / "py" / "navegantes.json").read_text("utf-8"))["centro"] == "B127"

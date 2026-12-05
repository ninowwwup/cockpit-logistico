# -*- coding: utf-8 -*-
import base64
import json
import re

import pytest

import config as cfgmod
import parse_sap as P
import sapgui
import solicitacoes as sol
from github_api import GitHub
from robo_sap import Robo


# ------------------------------------------------------------ sessão SAP falsa
class No:
    def __init__(self, nome, ses):
        self.nome, self.ses = nome, ses

    def __setattr__(self, k, v):
        if k in ("nome", "ses"):
            return object.__setattr__(self, k, v)
        self.ses.eventos.append((self.nome, "set", k, v))
        self.ses.valores[(self.nome, k)] = v

    def __getattr__(self, k):
        if k.startswith("__"):
            raise AttributeError(k)

        def chamar(*a):
            self.ses.eventos.append((self.nome, k, a))
        return chamar


class SessaoFalsa:
    Busy = False

    def __init__(self, ausentes=()):
        self.eventos, self.valores, self.ausentes = [], {}, set(ausentes)

    def findById(self, id_):
        if id_ in self.ausentes:
            raise RuntimeError("The control could not be found by id.")
        return No(id_, self)


CFG = cfgmod.carregar("nao_existe.json")
CFG["sap"]["usuario"] = "fulano"
CFG["sap"]["timeout_s"] = 5


def test_zsd042_preenche_datas_e_variante():
    s = SessaoFalsa()
    sapgui.preencher_zsd042(s, CFG, "2026-12-01", "2026-12-05")
    v = s.valores
    assert v[("wnd[0]/tbar[0]/okcd", "text")] == "/nzsd042"
    assert v[("wnd[1]/usr/txtV-LOW", "text")] == "fulano"
    assert v[("wnd[1]/usr/txtENAME-LOW", "text")] == ""
    assert v[("wnd[0]/usr/ctxtS_ERDAT-LOW", "text")] == "01.12.2026"
    assert v[("wnd[0]/usr/ctxtS_ERDAT-HIGH", "text")] == "05.12.2026"
    assert ("wnd[1]/tbar[0]/btn[8]", "press", ()) in s.eventos


def test_vl06o_preenche_datas_e_botoes():
    s = SessaoFalsa()
    sapgui.preencher_vl06o(s, CFG, "2026-12-01", "2026-12-10")
    assert s.valores[("wnd[0]/usr/ctxtIT_WADAT-LOW", "text")] == "01.12.2026"
    assert s.valores[("wnd[0]/usr/ctxtIT_WADAT-HIGH", "text")] == "10.12.2026"
    pressionados = [e[0] for e in s.eventos if e[1] == "press"]
    assert pressionados == ["wnd[0]/usr/btnBUTTON6", "wnd[0]/tbar[1]/btn[8]", "wnd[0]/tbar[1]/btn[18]"]


def test_erro_informa_passo_e_id():
    s = SessaoFalsa(ausentes=["wnd[0]/usr/ctxtS_ERDAT-LOW"])
    with pytest.raises(sapgui.ErroSap) as e:
        sapgui.preencher_zsd042(s, CFG, "2026-12-01", "2026-12-05")
    assert "ZSD042: data inicial" in str(e.value) and "ctxtS_ERDAT-LOW" in str(e.value)


def test_data_invalida():
    with pytest.raises(sapgui.ErroSap):
        sapgui.data_sap("32/13/2026")
    assert sapgui.data_sap("05/12/2026") == "05.12.2026"


# ------------------------------------------------------------ parse
def _exportacao_zsd042(sufixo="\t"):
    cab = ["Remessa", "Tipo doc.vendas", "Criado em", "Data de criação", "Hora da criação", "Preço crédito",
           "Nome", "Nome", "Material", "Qtd.remessa", "Documento referência", "Incoterms",
           "Escritório de vendas", "Região", "Centro", "Depósito", "Canal distribuição",
           "Bloq.Fat.Fornecimento", "Tipo de Lista"]
    lin = ["8006968009", "ZVEN", "06.10.2026", "20261007", "173430", "26.891,92-", "CLIENTE EXEMPLO LTDA",
           "RODONAVES TRANSP", "38CCVF60515MC", "4,000", "1006528899", "ZCO", "B450", "DF", "B158", "B114",
           "40", "Z9 Bloq", "Listas Liberadas"]
    texto = "Lista de Remessas\n\n" + "-" * 80 + "\n"
    texto += "|" + "\t".join(cab) + "\t|\n" + "-" * 80 + "\n"
    texto += "|" + "\t".join(lin) + "\t|\n" + "-" * 80 + "\n"
    texto += "|" + "\t".join(cab) + "\t|\n"  # cabeçalho repetido
    texto += "|" + "\t".join(["8006968010"] + lin[1:]) + "\t|\n"
    return texto


def test_parse_zsd042_cabecalhos_e_normalizacao(tmp_path):
    arq = tmp_path / "x.txt"
    arq.write_bytes(_exportacao_zsd042().encode("cp1252"))
    df, tipo, avisos = P.parse_arquivo(arq)
    assert tipo == "ZSD042" and list(df.columns) == [c for c in P.COLUNAS["ZSD042"] if c in P.MANTER["zsd042"]] and len(df) == 2
    r = df.iloc[0]
    assert r["Criado em"] == "06/10/2026" and r["Data de criação"] == "07/10/2026"
    assert r["Hora da criação"] == "17:34:30"
    assert r["Qtd.remessa"] == "4" and r["Remessa"] == "8006968009"
    assert r["Nome.1"] == "RODONAVES TRANSP"
    assert avisos == []


def test_anonimizacao(tmp_path):
    arq = tmp_path / "x.txt"
    arq.write_text(_exportacao_zsd042(), encoding="utf-8")
    df, _, _ = P.parse_arquivo(arq)
    assert "Nome" not in df.columns and "Preço crédito" not in df.columns and "Região" not in df.columns
    assert df["Nome.1"].iloc[0] == "RODONAVES TRANSP"
    # sem anonimizar o preço viria em pt-BR
    bruto, _, _ = P.montar_df(P.linhas_de_texto(_exportacao_zsd042()))
    assert bruto["Preço crédito"].iloc[0] == "-26891,92"


def test_parse_vl06o_sem_colunas_opcionais_nao_avisa(tmp_path):
    cab = P.COLUNAS["VL06O"]
    lin = ["8007022074", "1006554474", "B101", "B114", "999001", "CLIENTETESTE", "136,000", "00011583", "40",
           "PCASAGRANDE", "GAS R22", "000010", "08.12.2026", "KG", "C", "C", "C"]
    arq = tmp_path / "v.txt"
    arq.write_text("\t".join(cab) + "\n" + "\t".join(lin) + "\n", encoding="utf-8")
    df, tipo, avisos = P.parse_arquivo(arq)
    assert tipo == "VL06O" and df["Data SM"].iloc[0] == "08/12/2026"
    assert df["Qtd.remessa"].iloc[0] == "136"
    assert list(df.columns) == [c for c in P.COLUNAS["VL06O"] if c in P.MANTER["vl06o"]]   # lista branca
    assert "Recebedor mercadoria" not in df.columns and "Criado por" not in df.columns and "Item" not in df.columns
    assert avisos == []        # Data de criação, Data efetiva SM e Incoterms não são mais esperadas na VL06O


def test_csv_utf8_bom_e_nome(tmp_path):
    arq = tmp_path / "x.txt"
    arq.write_text(_exportacao_zsd042(), encoding="utf-8")
    df, _, _ = P.parse_arquivo(arq)
    nome = P.nome_arquivo("ZSD042", 1796500000000)
    assert re.fullmatch(r"SAP_ZSD042_\d{13}\.csv", nome)
    saida = P.gravar_csv(df, tmp_path / nome)
    cru = saida.read_bytes()
    assert cru.startswith(b"\xef\xbb\xbf") and b";" in cru.split(b"\n")[0]
    assert "Data de criação" in cru.decode("utf-8-sig").split("\n")[0]


def test_numeros():
    assert P.norm_numero("1.234,50", "auto", True) == "1234,50"
    assert P.norm_numero("1234.5", "auto", True) == "1234,50"
    assert P.norm_numero("4.000", "ptbr") == "4000"
    assert P.norm_numero("4.000", "auto") == "4"
    assert P.norm_numero("") == ""


def test_cabecalhos_batem_com_amostra_xlsx():
    import pathlib
    base = pathlib.Path(r"C:\Users\franc\Documents\Cockpit Operations Overview\ZSD042_VL06O")
    if not (base / "zsd042.xlsx").exists():
        pytest.skip("amostras ausentes")
    import pandas as pd
    assert list(pd.read_excel(base / "zsd042.xlsx", nrows=1).columns) == P.COLUNAS["ZSD042"]
    assert list(pd.read_excel(base / "VL06O.xlsx", nrows=1).columns) == P.COLUNAS["VL06O"]


# ------------------------------------------------------------ solicitações / status
def test_dedupe_de_pedido():
    ped = {"id": "A1", "transacoes": {"ZSD042": {"de": "2026-12-01", "ate": "2026-12-05"}}}
    assert sol.precisa_processar(ped, None, None)
    assert not sol.precisa_processar(ped, "A1", None)
    assert not sol.precisa_processar(ped, None, {"id": "A1", "estado": "concluido"})
    assert sol.precisa_processar(ped, None, {"id": "A1", "estado": "extraindo"})
    assert not sol.precisa_processar({}, None, None)


def test_formato_do_status():
    st = sol.montar_status("X", "concluido", "ok", {"ZSD042": {"estado": "concluido", "linhas": 3, "arquivo": "a.csv"}})
    assert set(st) == {"id", "estado", "atualizado_em", "mensagem", "robo_visto_em", "transacoes"}
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", st["atualizado_em"])
    assert sol.id_agendado().startswith("agendado-")


def test_intervalos_padrao_agendado():
    import datetime as dt
    i = sol.intervalos_agendados(CFG["agendado"], None, dt.date(2026, 12, 5))
    assert i["ZSD042"] == ("2026-11-28", "2026-12-05") and i["VL06O"] == ("2026-12-05", "2026-12-12")
    cfg = dict(CFG["agendado"], usar_ultimos_intervalos_solicitados=True)
    assert sol.intervalos_agendados(cfg, {"ZSD042": ["2026-12-01", "2026-12-02"]})["ZSD042"] == ("2026-12-01", "2026-12-02")


# ------------------------------------------------------------ GitHub (HTTP simulado) e fluxo completo
class RespostaFalsa:
    def __init__(self, status, corpo):
        self.status, self._c = status, json.dumps(corpo).encode()

    def read(self):
        return self._c

    def __enter__(self):
        return self

    def __exit__(self, *a):
        pass


class GitFalso:
    def __init__(self, conflitos=1):
        self.arquivos, self.puts, self.conflitos = {}, [], conflitos

    def __call__(self, req, timeout=None):
        import base64
        import urllib.error
        caminho = req.full_url.split("/contents/")[1].split("?")[0]
        if req.get_method() == "GET":
            if caminho not in self.arquivos:
                raise urllib.error.HTTPError(req.full_url, 404, "nf", {}, None)
            return RespostaFalsa(200, {"content": base64.b64encode(self.arquivos[caminho][0]).decode(),
                                       "sha": self.arquivos[caminho][1]})
        corpo = json.loads(req.data)
        if self.conflitos > 0 and caminho.endswith("status.json"):
            self.conflitos -= 1
            import io
            raise urllib.error.HTTPError(req.full_url, 409, "conflito", {}, io.BytesIO(b"{}"))
        self.puts.append((caminho, corpo))
        self.arquivos[caminho] = (base64.b64decode(corpo["content"]), "sha%d" % len(self.puts))
        return RespostaFalsa(201, {})


def test_fluxo_completo_com_conflito_409(tmp_path, monkeypatch):
    cfg = cfgmod.carregar("nao_existe.json")
    cfg["sap"]["usuario"] = "fulano"
    cfg["pastas"]["saida"] = str(tmp_path / "saida")
    cfg["github"]["token"] = "t"
    git = GitFalso()
    gh = GitHub("t", "o/r", "main", opener=git)
    bruto = tmp_path / "bruto.txt"
    bruto.write_text(_exportacao_zsd042(), encoding="utf-8")
    monkeypatch.setattr(sapgui, "extrair", lambda *a, **k: bruto)
    monkeypatch.setattr("time.sleep", lambda s: None)
    robo = Robo(cfg, enviar=True, gh=gh, conectar=lambda c: object())
    pedido = {"id": "ID1", "transacoes": {"ZSD042": {"de": "2026-12-01", "ate": "2026-12-05"}}}
    st = robo.processar("ID1", sol.intervalos_do_pedido(pedido))
    assert st["estado"] == "concluido" and st["transacoes"]["ZSD042"]["linhas"] == 2
    nome = st["transacoes"]["ZSD042"]["arquivo"]
    assert any(c.endswith("data/entrada/" + nome) for c, _ in git.puts)
    enviado = [v for k, v in git.arquivos.items() if k.endswith(nome)][0][0]
    assert enviado.startswith(b"\xef\xbb\xbf") and b"CLIENTE EXEMPLO" not in enviado
    final = json.loads([v for k, v in git.arquivos.items() if k.endswith("extracao_sap_status.json")][0][0])
    assert final["estado"] == "concluido"
    # segunda chamada com o mesmo id não reprocessa
    robo.estado.set(ultimo_id="ID1")
    assert robo.tratar_pedido(pedido) is None


def test_sem_dados_conclui_com_zero_linhas(tmp_path, monkeypatch):
    cfg = cfgmod.carregar("nao_existe.json")
    cfg["sap"]["usuario"] = "fulano"
    cfg["pastas"]["saida"] = str(tmp_path / "saida")
    monkeypatch.setattr(sapgui, "extrair", lambda *a, **k: None)
    robo = Robo(cfg, enviar=False, conectar=lambda c: object())
    st = robo.processar("m1", {"VL06O": ("2026-12-01", "2026-12-02")})
    assert st["estado"] == "concluido" and st["transacoes"]["VL06O"]["linhas"] == 0


def test_sem_sessao_sap_gera_erro_ptbr(tmp_path):
    cfg = cfgmod.carregar("nao_existe.json")
    cfg["sap"]["usuario"] = "fulano"
    cfg["pastas"]["saida"] = str(tmp_path / "saida")

    def falha(c):
        raise sapgui.ErroSap("Nenhuma conexão SAP aberta.")
    st = Robo(cfg, enviar=False, conectar=falha).processar("m2", {"ZSD042": ("2026-12-01", "2026-12-02")})
    assert st["estado"] == "erro" and "SAP" in st["mensagem"]


# ------------------------------------------------------------ robustez do ciclo, trava, "sem dados", heartbeat, limite
def _cfg_tmp(tmp_path):
    cfg = cfgmod.carregar("nao_existe.json")
    cfg["sap"]["usuario"] = "fulano"
    cfg["pastas"]["saida"] = str(tmp_path / "saida")
    cfg["pastas"]["logs"] = str(tmp_path / "logs")
    cfg["github"]["token"] = "t"
    return cfg


def test_ciclo_sobrevive_a_systemexit_da_espera_da_trava(tmp_path, monkeypatch):
    import robo_sap
    cfg = _cfg_tmp(tmp_path)
    (tmp_path / "c.json").write_text(json.dumps({"pastas": cfg["pastas"], "ciclo": {"intervalo_s": 0, "heartbeat_min": 30}}))
    chamadas = []

    def ciclo(self):
        chamadas.append(1)
        if len(chamadas) == 1:
            raise SystemExit("Já existe outra instância (extração SAP) em execução (PID 1).")
        if len(chamadas) == 2:
            raise RuntimeError("boom")
        raise KeyboardInterrupt
    monkeypatch.setattr(robo_sap.Robo, "ciclo_uma_vez", ciclo)
    monkeypatch.setattr("time.sleep", lambda s: None)
    with pytest.raises(KeyboardInterrupt):
        robo_sap.main(["--ciclo", "--sem-envio", "--config", str(tmp_path / "c.json")])
    assert len(chamadas) == 3                      # SystemExit e RuntimeError não derrubaram o laço
    assert not (tmp_path / "saida" / "ciclo.lock").exists()


def test_pedido_continua_pendente_se_a_trava_estourar_e_so_vira_tratado_depois(tmp_path, monkeypatch):
    import contextlib
    import robo_sap
    robo = Robo(_cfg_tmp(tmp_path), enviar=False, conectar=lambda c: object())
    pedido = {"id": "P1", "transacoes": {"ZSD042": {"de": "2026-12-01", "ate": "2026-12-02"}}}

    @contextlib.contextmanager
    def trava_ocupada(*a, **k):
        raise SystemExit("ocupado")
        yield
    monkeypatch.setattr(robo_sap, "trava", trava_ocupada)
    with pytest.raises(SystemExit):
        robo.tratar_pedido(pedido)
    assert robo.estado.get("ultimo_id") is None     # não perdeu o pedido
    monkeypatch.setattr(robo_sap, "trava", lambda *a, **k: contextlib.nullcontext())
    monkeypatch.setattr(sapgui, "extrair", lambda *a, **k: None)
    st = robo.tratar_pedido(pedido)
    assert st["estado"] == "concluido" and robo.estado.get("ultimo_id") == "P1"


def test_erro_terminal_marca_o_pedido_como_tratado(tmp_path, monkeypatch):
    import contextlib
    import robo_sap
    robo = Robo(_cfg_tmp(tmp_path), enviar=False, conectar=lambda c: (_ for _ in ()).throw(sapgui.ErroSap("sem SAP")))
    monkeypatch.setattr(robo_sap, "trava", lambda *a, **k: contextlib.nullcontext())
    st = robo.tratar_pedido({"id": "P2", "transacoes": {"ZSD042": {"de": "2026-12-01", "ate": "2026-12-02"}}})
    assert st["estado"] == "erro" and robo.estado.get("ultimo_id") == "P2"


def test_falha_inesperada_tenta_de_novo_ate_3_vezes(tmp_path, monkeypatch):
    import contextlib
    import robo_sap
    robo = Robo(_cfg_tmp(tmp_path), enviar=False, conectar=lambda c: object())
    monkeypatch.setattr(robo_sap, "trava", lambda *a, **k: contextlib.nullcontext())
    monkeypatch.setattr(robo, "processar", lambda *a, **k: (_ for _ in ()).throw(ValueError("inesperado")))
    pedido = {"id": "P3", "transacoes": {"VL06O": {"de": "2026-12-01", "ate": "2026-12-02"}}}
    for _ in range(2):
        with pytest.raises(ValueError):
            robo.tratar_pedido(pedido)
        assert robo.estado.get("ultimo_id") is None
    st = robo.tratar_pedido(pedido)                 # 3a falha: erro terminal publicado
    assert st["estado"] == "erro" and robo.estado.get("ultimo_id") == "P3"


def test_trava_orfa_por_pid_reaproveitado(tmp_path):
    import os
    import robo_sap
    meu = os.getpid()
    inicio = robo_sap._inicio_processo(meu)
    assert robo_sap._trava_ativa(str(meu))                                   # formato antigo: só o PID vivo
    assert not robo_sap._trava_ativa("") and not robo_sap._trava_ativa("abc")
    if inicio is not None:                                                    # com horário de início dá para distinguir
        assert robo_sap._trava_ativa(f"{meu};{inicio}")
        assert not robo_sap._trava_ativa(f"{meu};{inicio - 3600}")           # mesmo PID, outro processo (reaproveitado)
    # a trava de verdade grava PID;INICIO e é liberada ao sair
    lock = tmp_path / "x.lock"
    with robo_sap.trava(lock):
        assert lock.read_text().split(";")[0] == str(meu)
        with pytest.raises(SystemExit):
            with robo_sap.trava(lock, 0):
                pass
    assert not lock.exists()
    lock.write_text(f"{meu};1.0" if inicio is not None else "99999999")       # órfã: é limpa e assumida
    with robo_sap.trava(lock):
        pass


def test_extrair_so_trata_mensagem_de_sem_dados_como_zero_linhas(monkeypatch, tmp_path):
    monkeypatch.setattr(sapgui, "preencher_zsd042", lambda *a, **k: None)
    monkeypatch.setattr(sapgui, "existe", lambda s, i: False)
    cfg = _cfg_tmp(tmp_path)

    def com_barra(txt, tipo):
        monkeypatch.setattr(sapgui, "barra_status", lambda s: (txt, tipo))
        return sapgui.extrair(object(), cfg, "ZSD042", "2026-12-01", "2026-12-02", tmp_path, 1)
    assert com_barra("Nenhum registro encontrado", "S") is None
    assert com_barra("Nenhum dado selecionado", "I") is None
    for txt, tipo in (("Você não tem autorização para a transação ZSD042", "E"),
                      ("Nenhum registro encontrado", "E"),                   # tipo de erro vence o texto
                      ("Preencha todos os campos obrigatórios", "W"),
                      ("Sistema em manutenção", "A"),
                      ("Algo desconhecido", "S")):
        with pytest.raises(sapgui.ErroSap) as e:
            com_barra(txt, tipo)
        assert txt in str(e.value)


def test_heartbeat_so_escreve_quando_o_visto_esta_velho(tmp_path):
    import datetime as dt
    cfg = _cfg_tmp(tmp_path)
    git = GitFalso(conflitos=0)
    gh = GitHub("t", "o/r", "main", opener=git)
    robo = Robo(cfg, enviar=True, gh=gh, conectar=lambda c: object())
    caminho = cfg["github"]["arquivo_status"]
    agora = dt.datetime.now(dt.timezone.utc)
    fmt = lambda d: d.strftime("%Y-%m-%dT%H:%M:%SZ")
    git.arquivos[caminho] = (json.dumps({"id": "x", "estado": "concluido", "robo_visto_em": fmt(agora - dt.timedelta(minutes=5))}).encode(), "s1")
    robo.heartbeat()
    assert git.puts == []                                                    # visto há 5 min (< 30): nenhum commit
    git.arquivos[caminho] = (json.dumps({"id": "x", "estado": "concluido", "robo_visto_em": fmt(agora - dt.timedelta(minutes=45))}).encode(), "s2")
    robo.heartbeat()
    assert len(git.puts) == 1
    gravado = json.loads(base64.b64decode(git.puts[0][1]["content"]))
    assert gravado["robo_visto_em"] >= fmt(agora) and gravado["id"] == "x"


def _http_erro(codigo, headers, mensagem):
    import io
    import urllib.error

    def opener(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, codigo, "x", headers, io.BytesIO(json.dumps({"message": mensagem}).encode()))
    return GitHub("t", "o/r", "main", opener=opener)


def test_github_distingue_limite_de_requisicoes_de_falta_de_permissao():
    from github_api import ErroGitHub, ErroLimiteGitHub
    with pytest.raises(ErroLimiteGitHub) as e:
        _http_erro(403, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "9999999999"}, "API rate limit exceeded").ler("a.json")
    assert e.value.espera_s > 1
    with pytest.raises(ErroLimiteGitHub):
        _http_erro(403, {"Retry-After": "30"}, "You have exceeded a secondary rate limit").gravar("a.json", b"x", "m")
    with pytest.raises(ErroGitHub) as e:
        _http_erro(403, {"X-RateLimit-Remaining": "4000"}, "Resource not accessible by personal access token").gravar("a.json", b"x", "m", tentativas=1)
    assert not isinstance(e.value, ErroLimiteGitHub) and "permissão" in str(e.value)

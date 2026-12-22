"""
Processa as bases colocadas em data/entrada/ e publica o dashboard.

Uso:
    python pipeline/processar.py                    # processa data/entrada/*
    python pipeline/processar.py --arquivo X.csv    # processa um arquivo específico
    python pipeline/processar.py --build-site _site # monta a pasta publicada no GitHub Pages

Para cada base processada:
    data/historico/AAAA-MM-DD/HHMM__<arquivo>/bruta.<ext>.gz   -> base crua, intacta (byte a byte)
    data/historico/AAAA-MM-DD/HHMM__<arquivo>/tratada.csv.gz   -> base tratada (regras aplicadas)
    data/historico/AAAA-MM-DD/HHMM__<arquivo>/dashboard.json   -> visões calculadas
    data/publicado/dashboard.json                              -> versão mais recente (a que o site mostra)
    data/publicado/base_tratada.csv.gz                         -> download da base tratada
    data/publicado/historico.json                              -> índice de todas as importações

Base de cubagem (Acompanhamento Saída por Nota Fiscal, coluna 'Cubagem (m³)'), reconhecida pelo cabeçalho:
    data/historico_cubagem/AAAA-MM-DD/HHMM__<arquivo>/         -> bruta (sem dados pessoais), tratada e meta
    data/publicado/cubagem.json                                -> cubagem cruzada com a última base principal
    data/publicado/historico_cubagem.json                      -> índice das cubagens importadas
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import re
import shutil
import sys
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ / "pipeline"))
import cockpit  # noqa: E402


def _json_default(o):
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating,)):
        return None if np.isnan(o) else float(o)
    if hasattr(o, "isoformat"):
        return o.isoformat()
    return str(o)


def salvar_json(obj, caminho: Path):
    caminho.parent.mkdir(parents=True, exist_ok=True)
    txt = json.dumps(obj, ensure_ascii=False, separators=(",", ":"), default=_json_default)
    txt = re.sub(r"(?<=[,\[:])-?(?:NaN|Infinity)(?=[,\]}])", "null", txt)
    caminho.write_text(txt, encoding="utf-8")


def assinatura_pipeline() -> str:
    """Impressão digital do que decide o resultado do tratamento: pipeline/*.py + config/regras.json (quebras de
    linha normalizadas: o mesmo hash no Windows e no Linux). Gravada em meta.hash_pipeline do painel publicado;
    mudou => as bases do histórico precisam ser reprocessadas."""
    h = hashlib.sha256()
    arqs = sorted((RAIZ / "pipeline").glob("*.py")) + [RAIZ / "config" / "regras.json"]
    for f in arqs:
        h.update(f.name.encode() + b"\0" + f.read_bytes().replace(b"\r\n", b"\n") + b"\0")
    return h.hexdigest()[:16]


def precisa_reprocessar(dados: Path, regras: dict) -> bool:
    """Compara versao_regras + hash do pipeline/regras com o que o painel publicado registrou (e não com o git)."""
    arq = dados / "publicado" / "dashboard.json"
    if not arq.exists():
        return any((dados / "historico").glob("*/*/bruta.*.gz"))
    try:
        meta = json.loads(arq.read_text("utf-8"))["meta"]
    except Exception:
        return True
    return meta.get("versao_regras") != regras.get("versao_regras") or meta.get("hash_pipeline") != assinatura_pipeline()


# ----------------------------------------------------------------------------- arquivos rejeitados e avisos
# Um arquivo ruim não pode travar o pipeline: ele é apagado da entrada (a crua traz dados pessoais e NÃO pode ir
# para o git) e só o nome + o motivo ficam em data/rejeitados/log.json; o painel mostra o aviso.
PASTA_REJEITADOS = "rejeitados"
AVISO_REJEITADO_HORAS = 24


def _motivo(e: BaseException) -> str:
    txt = [l for l in str(e).splitlines() if l.strip()]
    return (txt[-1] if txt else type(e).__name__).strip()[:300]


def registrar_rejeicao(dados: Path, nome: str, erro: BaseException):
    log = dados / PASTA_REJEITADOS / "log.json"
    try:
        itens = json.loads(log.read_text("utf-8")) if log.exists() else []
    except Exception:
        itens = []
    itens.append({"arquivo": re.sub(r"[^\w.\-]", "_", nome)[:120], "motivo": _motivo(erro),
                  "em": datetime.now(cockpit.TZ_BR).strftime("%Y-%m-%dT%H:%M:%S")})
    salvar_json(itens[-50:], log)


def aplicar_avisos(dados: Path):
    """Grava no dashboard publicado (meta) o que o painel deve avisar: arquivos rejeitados nas últimas 24 h. Idempotente."""
    arq = dados / "publicado" / "dashboard.json"
    if not arq.exists():
        return
    try:
        dash = json.loads(arq.read_text("utf-8"))
    except Exception:
        return
    meta = dash["meta"]
    agora = datetime.now(cockpit.TZ_BR).replace(tzinfo=None)
    rej = []
    log = dados / PASTA_REJEITADOS / "log.json"
    if log.exists():
        try:
            # Só arquivos enviados pelo time; erros internos do reprocessamento ficam apenas no log.
            rej = [r for r in json.loads(log.read_text("utf-8"))
                   if not str(r.get("arquivo", "")).startswith("reprocessar_")
                   and (agora - datetime.fromisoformat(r["em"])).total_seconds() < AVISO_REJEITADO_HORAS * 3600]
        except Exception:
            rej = []
    if meta.get("rejeitados") == (rej or None) and "base_parcial" not in meta:
        return
    meta.pop("rejeitados", None); meta.pop("base_parcial", None)
    if rej:
        meta["rejeitados"] = rej
    salvar_json(dash, arq)
    escrever_versao(dados)
    escrever_painel_diretoria(dados)


def escrever_versao(dados: Path) -> dict:
    """Grava data/publicado/versao.json a partir do dashboard publicado: arquivo minúsculo que o painel consulta
    (furando o cache do CDN) para saber se há base nova. Devolve o conteúdo, ou {} se não há dashboard publicado."""
    arq = dados / "publicado" / "dashboard.json"
    if not arq.exists():
        return {}
    dash = json.loads(arq.read_text("utf-8"))
    m = dash["meta"]
    per = m.get("periodo_base") or {}
    versao = {"processado_em": m.get("processado_em"), "data_extracao": m["data_extracao"], "arquivo": m.get("arquivo"),
              "linhas": int(dash["qualidade"]["linhas_lidas"]),
              "periodo": {"inicio": per.get("inicio"), "fim": per.get("fim")}}
    salvar_json(versao, dados / "publicado" / "versao.json")
    return versao


def escrever_painel_diretoria(dados: Path) -> dict | None:
    """Grava data/publicado/painel_diretoria.json: só o Acompanhamento Geral por canal (data de referência x status),
    SEM os faturados (status "5."), agregado, mais a contagem SAP (pendentes/bloqueadas) quando há sap.json. É o que a página /dashboard/ (link da
    diretoria) lê no lugar do dashboard.json, que traz a lista de pedidos. Sem pedido, remessa, cliente ou transportadora.
    Devolve o conteúdo, ou None se não há dashboard publicado."""
    arq = dados / "publicado" / "dashboard.json"
    if not arq.exists():
        return None
    dash = json.loads(arq.read_text("utf-8"))
    m, regras = dash["meta"], dash["regras"]
    ac = dash["acompanhamento"]
    ci = {c: i for i, c in enumerate(ac["cols"])}
    # a gerência não vê faturado: sai antes do cálculo (colunas, totais por dia, totais e datas só com faturado)
    status = [s for s in regras["status_no_acompanhamento"] if not s.startswith("5.")]
    refs = regras.get("data_referencia_por_canal") or {}
    sap = None
    sap_arq = dados / "publicado" / "sap.json"
    if sap_arq.exists():
        try:
            sap = json.loads(sap_arq.read_text("utf-8"))
            if not sap.get("zsd042") or not (sap.get("meta") or {}).get("zsd042"):
                sap = None
        except Exception:
            sap = None
    st_sap = {"pendente": "0. Pendente de integração no WMS", "bloqueada": "Bloqueada no SAP"}
    if sap:
        st_sap |= {k: v for k, v in ((sap["meta"].get("config") or {}).get("status") or {}).items() if k in st_sap}
        rs = sap["zsd042"]["resumo"]
        ri = {c: i for i, c in enumerate(rs["cols"])}
    canais = []
    for canal in regras["ordem_canais"]:
        por_dia: dict = {}
        deps = set()
        for r in ac["rows"]:
            if r[ci["Canal"]] != canal:
                continue
            if r[ci["status"]] not in status:
                continue   # etapa fora das colunas da tabela: não entra
            v = por_dia.setdefault(r[ci["data"]], [0] * len(status))
            v[status.index(r[ci["status"]])] += int(r[ci["pedidos"]])
            if r[ci["Depósito"]] is not None:
                deps.add(str(r[ci["Depósito"]]))
        linhas = [{"d": d, "v": por_dia[d]} for d in sorted(por_dia)]
        tot_st = [sum(l["v"][i] for l in linhas) for i in range(len(status))]
        cont = None
        if sap:
            cont = {"pend": 0, "bloq": 0}
            for r in rs["rows"]:
                if r[ri["Canal"]] != canal:
                    continue
                k = "pend" if r[ri["Status SAP"]] == st_sap["pendente"] else "bloq" if r[ri["Status SAP"]] == st_sap["bloqueada"] else None
                if k:
                    cont[k] += int(r[ri["remessas"]])
        canais.append({"canal": canal, "total": sum(tot_st), "status": status, "linhas": linhas, "totais_status": tot_st,
                       "depositos": sorted(deps), "referencia": refs.get(canal, "Cadastrada em"), "sap": cont})
    out = {"meta": {"data_extracao": m["data_extracao"], "processado_em": m.get("processado_em"), "arquivo": m.get("arquivo")},
           "canais": canais}
    salvar_json(out, dados / "publicado" / "painel_diretoria.json")
    return out


def resumo_snapshot(dash: dict) -> dict:
    """Linha do histórico: KPIs + backlog por canal x status (para a tendência entre importações)."""
    a = dash["acompanhamento"]
    i_c, i_s, i_p = a["cols"].index("Canal"), a["cols"].index("status"), a["cols"].index("pedidos")
    por_canal: dict = {}
    for r in a["rows"]:
        por_canal.setdefault(r[i_c], {}).setdefault(r[i_s], 0)
        por_canal[r[i_c]][r[i_s]] += r[i_p]
    return {
        "data_extracao": dash["meta"]["data_extracao"],
        "processado_em": dash["meta"]["processado_em"],
        "arquivo": dash["meta"]["arquivo"],
        "enviado_por": os.environ.get("GITHUB_ACTOR", os.environ.get("USERNAME", "local")),
        "linhas_lidas": dash["qualidade"]["linhas_lidas"],
        "linhas_tratadas": dash["qualidade"]["linhas_tratadas"],
        "kpis": dash["kpis"],
        "acompanhamento_por_canal": por_canal,
    }


def base_anterior(dados: Path, ext) -> tuple:
    """Tratada mais recente do histórico com extração anterior a `ext` -> (DataFrame, datetime) ou (None, None)."""
    if ext is None:
        return None, None
    alvo = ext.strftime("%Y-%m-%dT%H:%M:%S")
    melhor = None
    idx = dados / "publicado" / "historico.json"
    if idx.exists():  # caminho rápido: índice tem extração e pasta de cada base
        try:
            for h in json.loads(idx.read_text("utf-8")):
                pasta = Path(h["pasta"])
                pasta = pasta if pasta.is_absolute() else RAIZ / pasta
                if not (pasta / "tratada.csv.gz").exists():
                    pasta = dados / "historico" / h["data_extracao"][:10] / Path(h["pasta"]).name
                if h["data_extracao"] < alvo and (pasta / "tratada.csv.gz").exists() and \
                        (melhor is None or h["data_extracao"] > melhor[0]):
                    melhor = (h["data_extracao"], pasta)
        except Exception:
            melhor = None
    for d in ([] if melhor else (dados / "historico").glob("*/*/dashboard.json")):
        if not (d.parent / "tratada.csv.gz").exists():
            continue
        try:
            e = json.loads(d.read_text("utf-8"))["meta"]["data_extracao"]
        except Exception:
            continue
        if e < alvo and (melhor is None or e > melhor[0]):
            melhor = (e, d.parent)
    if melhor is None:
        return None, None
    df = cockpit.ler_tratada((melhor[1] / "tratada.csv.gz").read_bytes())
    return df, datetime.fromisoformat(melhor[0])


def processar_arquivo(caminho: Path, regras: dict, dados: Path) -> dict:
    """Processa uma exportação do WMS. A cubagem (Acompanhamento Saída por Nota Fiscal) é reconhecida pela
    coluna 'Cubagem (m³)' e as bases do SAP (ZSD042, VL06O) pelas suas colunas, não pelo nome do arquivo;
    qualquer outra vai para o fluxo do Acompanhamento Geral."""
    conteudo = caminho.read_bytes()
    nome = caminho.name
    if cockpit.eh_base_navegantes(conteudo, nome):
        raise ValueError(cockpit.MSG_NAVEGANTES)
    tipo = cockpit.detectar_tipo(conteudo, nome)
    if tipo == "cubagem":
        return processar_cubagem_arquivo(caminho, regras, dados)
    if tipo.startswith("sap_"):
        return processar_sap_arquivo(caminho, regras, dados)
    anterior, ext_ant = base_anterior(dados, cockpit.extrair_data_exportacao(nome))
    base, dash = cockpit.processar(conteudo, nome, regras, anterior=anterior, ext_anterior=ext_ant)
    dash["meta"]["hash_pipeline"] = assinatura_pipeline()
    # base crua para o repositório público: MESMA função e argumentos do navegador (cockpit.anonimizar)
    bruta, nome_b = cockpit.anonimizar(conteudo, nome, regras, "base")

    ext = dash["meta"]["data_extracao"]  # 2026-11-29T18:59:14
    pasta = dados / "historico" / ext[:10] / f"{ext[11:13]}{ext[14:16]}__{Path(nome).stem.replace('.csv', '')}"
    pasta.mkdir(parents=True, exist_ok=True)

    # 1) Base crua (comprimida), só com a lista branca de colunas; o nome do cliente vira "(CLIENTE)".
    nome_bruta = "bruta" + "".join(Path(nome_b.replace(".gz", "")).suffixes or [".csv"]) + ".gz"
    # mtime=0: mesmo conteúdo -> mesmos bytes (reprocessar não reescreve o histórico no git à toa)
    with open(pasta / nome_bruta, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as f:
        f.write(bruta)

    # 2) Base tratada
    publicar = cockpit.base_para_publicar(base, regras)
    publicar.to_csv(pasta / "tratada.csv.gz", index=False, sep=";", encoding="utf-8-sig",
                    date_format="%d/%m/%Y %H:%M:%S", compression={"method": "gzip", "mtime": 0})

    # 3) Dashboard
    salvar_json(dash, pasta / "dashboard.json")

    # 4) Publicado (apenas se for a extração mais recente; base menor/de outro período também vira o painel)
    pub = dados / "publicado"
    pub.mkdir(parents=True, exist_ok=True)
    atual = pub / "dashboard.json"
    mais_recente = True
    if atual.exists():
        try:
            mais_recente = ext >= json.loads(atual.read_text("utf-8"))["meta"]["data_extracao"]
        except Exception:
            pass
    publicada = mais_recente
    if publicada:
        shutil.copy(pasta / "dashboard.json", atual)
        shutil.copy(pasta / "tratada.csv.gz", pub / "base_tratada.csv.gz")
        escrever_versao(dados)
        escrever_painel_diretoria(dados)

    # 5) Índice do histórico
    idx_path = pub / "historico.json"
    idx = json.loads(idx_path.read_text("utf-8")) if idx_path.exists() else []
    snap = resumo_snapshot(dash)
    try:
        snap["pasta"] = pasta.resolve().relative_to(RAIZ).as_posix()
    except ValueError:
        snap["pasta"] = pasta.as_posix()
    idx = [s for s in idx if s["data_extracao"] != snap["data_extracao"]] + [snap]
    idx.sort(key=lambda s: s["data_extracao"])
    salvar_json(idx, idx_path)

    q = dash["qualidade"]
    print(f"✔ {nome}: {q['linhas_lidas']} linhas lidas → {q['linhas_tratadas']} tratadas "
          f"(extração {ext}{', publicada' if publicada else ', histórico apenas'})")
    return dash


# ----------------------------------------------------------------------------- cubagem
# Base de cubagem (m³ por nota fiscal), ~1x por dia. Fica numa árvore própria do histórico para não
# se misturar com as bases do Acompanhamento Geral:
#   data/historico_cubagem/AAAA-MM-DD/HHMM__<arquivo>/bruta.csv.gz   crua, sem os dados pessoais
#                                                      tratada.csv.gz  pedido, NF, transportadora, m³, status
#                                                      meta.json       arquivo, extração e qualidade
#   data/publicado/cubagem.json            cruzamento da última cubagem com a última base principal
#   data/publicado/historico_cubagem.json  índice das cubagens importadas
PASTA_CUBAGEM = "historico_cubagem"


def processar_cubagem_arquivo(caminho: Path, regras: dict, dados: Path) -> dict:
    conteudo = caminho.read_bytes()
    nome = caminho.name
    bruto = cockpit.ler_cubagem(conteudo, nome)
    cub, q, data_ext = cockpit.tratar_cubagem(bruto, regras, nome)
    bruta, nome_b = cockpit.anonimizar(conteudo, nome, regras, "cubagem")
    ext = data_ext.strftime("%Y-%m-%dT%H:%M:%S")
    pasta = dados / PASTA_CUBAGEM / ext[:10] / f"{ext[11:13]}{ext[14:16]}__{Path(nome).stem.replace('.csv', '')}"
    pasta.mkdir(parents=True, exist_ok=True)

    # base crua: repositório público, só a lista branca de colunas (regras.json › colunas_publicaveis)
    nome_bruta = "bruta" + "".join(Path(nome_b.replace(".gz", "")).suffixes or [".csv"]) + ".gz"
    for antiga in pasta.glob("bruta.*.gz"):
        antiga.unlink()
    with open(pasta / nome_bruta, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as f:
        f.write(bruta)
    cub.to_csv(pasta / "tratada.csv.gz", index=False, sep=";", encoding="utf-8-sig",
               compression={"method": "gzip", "mtime": 0})
    salvar_json({"arquivo": nome.removesuffix(".gz"), "data_extracao": ext, "qualidade": q}, pasta / "meta.json")

    # índice
    pub = dados / "publicado"
    idx_path = pub / "historico_cubagem.json"
    idx = json.loads(idx_path.read_text("utf-8")) if idx_path.exists() else []
    snap = {"data_extracao": ext, "processado_em": datetime.now(cockpit.TZ_BR).strftime("%Y-%m-%dT%H:%M:%S"),
            "arquivo": nome.removesuffix(".gz"), "enviado_por": os.environ.get("GITHUB_ACTOR", os.environ.get("USERNAME", "local")),
            "linhas": q["linhas_lidas"], "m3_total": q["m3_total"]}
    try:
        snap["pasta"] = pasta.resolve().relative_to(RAIZ).as_posix()
    except ValueError:
        snap["pasta"] = pasta.as_posix()
    idx = [s for s in idx if s["data_extracao"] != ext] + [snap]
    idx.sort(key=lambda s: s["data_extracao"])
    salvar_json(idx, idx_path)

    cubagem = recalcular_cubagem(dados, regras)
    print(f"✔ {nome}: cubagem, {q['linhas_lidas']} linhas, {q['m3_total']:.3f} m³ (extração {ext})")
    return cubagem


def ultima_cubagem(dados: Path):
    """Pasta da cubagem mais recente do histórico (as pastas AAAA-MM-DD/HHMM__ ordenam por extração)."""
    pastas = sorted(p.parent for p in (dados / PASTA_CUBAGEM).glob("*/*/tratada.csv.gz"))
    return pastas[-1] if pastas else None


def recalcular_cubagem(dados: Path, regras: dict):
    """Cruza a cubagem mais recente guardada com a base principal publicada e grava publicado/cubagem.json.
    Roda quando chega uma cubagem nova (cruza com a última base principal) e quando chega uma base
    principal nova (cruza com a última cubagem). Sem cubagem guardada não faz nada."""
    pasta = ultima_cubagem(dados)
    if pasta is None:
        return None
    meta = json.loads((pasta / "meta.json").read_text("utf-8"))
    cub = cockpit.ler_tratada_cubagem((pasta / "tratada.csv.gz").read_bytes())
    dash = None
    arq = dados / "publicado" / "dashboard.json"
    if arq.exists():
        try:
            dash = json.loads(arq.read_text("utf-8"))
        except Exception:
            dash = None
    cubagem = cockpit.montar_cubagem(cub, meta["qualidade"], datetime.fromisoformat(meta["data_extracao"]),
                                     regras, meta["arquivo"], dash)
    salvar_json(cubagem, dados / "publicado" / "cubagem.json")
    return cubagem


def _reprocessar_lote(brutas, processa, dados: Path, regras: dict, erros: list | None):
    """Reaplica as regras em cada base crua; um erro numa base não derruba as outras (vai para `erros` e o log)."""
    import tempfile
    n = 0
    with tempfile.TemporaryDirectory() as tmp:
        for b in brutas:
            nome = b.parent.name.split("__", 1)[-1] + "".join(Path(b.name).suffixes[:-1])
            try:
                orig = Path(tmp) / nome
                orig.write_bytes(gzip.decompress(b.read_bytes()))
                processa(orig, regras, dados)
                n += 1
            except Exception as e:  # noqa: BLE001
                print(f"✖ reprocessar {b.parent.name}: {_motivo(e)}", file=sys.stderr)
                registrar_rejeicao(dados, f"reprocessar_{b.parent.name}", e)
                if erros is not None:
                    erros.append((b.parent.name, e))
    return n


def reprocessar_cubagem(dados: Path, regras: dict, erros: list | None = None) -> int:
    """Reaplica as regras atuais em todas as cubagens cruas do histórico."""
    brutas = sorted((dados / PASTA_CUBAGEM).glob("*/*/bruta.*.gz"))
    sobras = _linhas_sem_pasta(dados, PASTA_CUBAGEM)
    (dados / "publicado" / "historico_cubagem.json").unlink(missing_ok=True)
    _reprocessar_lote(brutas, processar_cubagem_arquivo, dados, regras, erros)
    _devolver_linhas(dados, PASTA_CUBAGEM, sobras)
    return len(brutas)


# ----------------------------------------------------------------------------- SAP (ZSD042 e VL06O)
# Fica numa árvore própria do histórico, ao lado da cubagem:
#   data/historico_sap/AAAA-MM-DD/HHMM__<arquivo>/bruta.csv.gz   crua, sem nome do cliente, preço, recebedor e usuário
#                                                 tratada.csv.gz  1 linha por remessa
#                                                 meta.json       tipo (zsd042|vl06o), arquivo, extração, qualidade
#   data/publicado/sap.json            as duas bases cruzadas com a última base do WMS
#   data/publicado/historico_sap.json  índice das bases SAP importadas
PASTA_SAP = "historico_sap"


def processar_sap_arquivo(caminho: Path, regras: dict, dados: Path):
    conteudo = caminho.read_bytes()
    nome = caminho.name
    tipo, bruto = cockpit.ler_sap(conteudo, nome)
    chave = "zsd042" if tipo == "sap_zsd042" else "vl06o"
    fn = cockpit.tratar_zsd042 if chave == "zsd042" else cockpit.tratar_vl06o
    tratada, q, data_ext = fn(bruto, regras, nome)
    bruta, nome_b = cockpit.anonimizar(conteudo, nome, regras, tipo)
    ext = data_ext.strftime("%Y-%m-%dT%H:%M:%S")
    pasta = dados / PASTA_SAP / ext[:10] / f"{ext[11:13]}{ext[14:16]}__{Path(nome).stem.replace('.csv', '')}"
    pasta.mkdir(parents=True, exist_ok=True)

    # base crua: repositório público, só a lista branca de colunas (mesmo se o arquivo já veio sem o resto)
    nome_bruta = "bruta" + "".join(Path(nome_b.replace(".gz", "")).suffixes or [".csv"]) + ".gz"
    for antiga in pasta.glob("bruta.*.gz"):
        antiga.unlink()
    with open(pasta / nome_bruta, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as f:
        f.write(bruta)
    tratada.to_csv(pasta / "tratada.csv.gz", index=False, sep=";", encoding="utf-8-sig",
                   compression={"method": "gzip", "mtime": 0})
    salvar_json({"tipo": chave, "arquivo": nome.removesuffix(".gz"), "data_extracao": ext, "qualidade": q}, pasta / "meta.json")

    pub = dados / "publicado"
    idx_path = pub / "historico_sap.json"
    idx = json.loads(idx_path.read_text("utf-8")) if idx_path.exists() else []
    snap = {"tipo": chave, "data_extracao": ext,
            "processado_em": datetime.now(cockpit.TZ_BR).strftime("%Y-%m-%dT%H:%M:%S"),
            "arquivo": nome.removesuffix(".gz"), "enviado_por": os.environ.get("GITHUB_ACTOR", os.environ.get("USERNAME", "local")),
            "linhas": q["linhas_lidas"], "remessas": q["remessas"]}
    try:
        snap["pasta"] = pasta.resolve().relative_to(RAIZ).as_posix()
    except ValueError:
        snap["pasta"] = pasta.as_posix()
    idx = [s for s in idx if not (s["tipo"] == chave and s["data_extracao"] == ext)] + [snap]
    idx.sort(key=lambda s: (s["data_extracao"], s["tipo"]))
    salvar_json(idx, idx_path)

    sap = recalcular_sap(dados, regras)
    print(f"✔ {nome}: {chave.upper()}, {q['linhas_lidas']} linhas → {q['remessas']} remessas (extração {ext})")
    return sap


def ultima_sap(dados: Path, chave: str):
    """(pasta, meta) da base SAP mais recente do tipo `chave` ('zsd042' ou 'vl06o'), ou None."""
    for pasta in sorted((p.parent for p in (dados / PASTA_SAP).glob("*/*/tratada.csv.gz")), reverse=True):
        try:
            meta = json.loads((pasta / "meta.json").read_text("utf-8"))
        except Exception:
            continue
        if meta.get("tipo") == chave:
            return pasta, meta
    return None


def wms_publicado(dados: Path):
    """Última base do WMS publicada (dashboard + todos os pedidos da base tratada) no formato do cruzamento SAP."""
    arq = dados / "publicado" / "dashboard.json"
    if not arq.exists():
        return None
    try:
        dash = json.loads(arq.read_text("utf-8"))
    except Exception:
        return None
    tratada = None
    bt = dados / "publicado" / "base_tratada.csv.gz"
    if bt.exists():
        try:
            tratada = cockpit.ler_tratada(bt.read_bytes())
        except Exception:
            tratada = None
    return cockpit.wms_para_sap(dash, tratada)


def recalcular_sap(dados: Path, regras: dict):
    """Cruza a ZSD042 e a VL06O mais recentes guardadas com a última base do WMS e grava publicado/sap.json.
    Roda quando chega base SAP nova e quando chega base principal nova (ou regras novas)."""
    bases = {}
    for chave in ("zsd042", "vl06o"):
        achada = ultima_sap(dados, chave)
        if achada:
            pasta, meta = achada
            bases[chave] = {"df": cockpit.ler_tratada_sap((pasta / "tratada.csv.gz").read_bytes()),
                            "meta": {k: meta.get(k) for k in ("arquivo", "data_extracao", "qualidade")}}
    if not bases:
        return None
    sap = cockpit.montar_sap(bases.get("zsd042"), bases.get("vl06o"), wms_publicado(dados), regras)
    salvar_json(sap, dados / "publicado" / "sap.json")
    escrever_painel_diretoria(dados)
    return sap


def reprocessar_sap(dados: Path, regras: dict, erros: list | None = None) -> int:
    """Reaplica as regras atuais em todas as bases SAP cruas do histórico."""
    brutas = sorted((dados / PASTA_SAP).glob("*/*/bruta.*.gz"))
    sobras = _linhas_sem_pasta(dados, PASTA_SAP)
    (dados / "publicado" / "historico_sap.json").unlink(missing_ok=True)
    _reprocessar_lote(brutas, processar_sap_arquivo, dados, regras, erros)
    _devolver_linhas(dados, PASTA_SAP, sobras)
    return len(brutas)


def reconstruir_ultima_bruta(dados: Path):
    """Recria o arquivo original a partir de data/historico/.../bruta.*.gz mais recente."""
    brutas = sorted((dados / "historico").glob("*/*/bruta.*.gz"))
    if not brutas:
        return None
    b = brutas[-1]
    nome_orig = b.parent.name.split("__", 1)[-1] + "".join(Path(b.name).suffixes[:-1])
    tmp = Path(os.environ.get("RUNNER_TEMP", "/tmp")) / nome_orig
    tmp.write_bytes(gzip.decompress(b.read_bytes()))
    return tmp


def reprocessar_tudo(dados: Path, regras: dict, erros: list | None = None) -> int:
    """Reaplica as regras atuais em todas as bases cruas do histórico, da mais antiga à mais nova.
    Refaz base tratada, visões, índice do histórico e a versão publicada. Um erro numa base não interrompe as
    outras: vai para `erros` e para data/rejeitados/log.json."""
    brutas = sorted((dados / "historico").glob("*/*/bruta.*.gz"))
    pub = dados / "publicado"
    sobras = _linhas_sem_pasta(dados, "historico")
    for arq in ("dashboard.json", "historico.json", "base_tratada.csv.gz", "versao.json", "painel_diretoria.json"):
        (pub / arq).unlink(missing_ok=True)
    _reprocessar_lote(brutas, processar_arquivo, dados, regras, erros)
    _devolver_linhas(dados, "historico", sobras)
    reprocessar_cubagem(dados, regras, erros)
    recalcular_cubagem(dados, regras)
    reprocessar_sap(dados, regras, erros)
    recalcular_sap(dados, regras)
    return len(brutas)


# ----------------------------------------------------------------------------- retenção do histórico
# O histórico vive no branch 'dados' (um commit órfão por execução). regras.json › retencao_historico:
#   dias_bases_completas  pastas AAAA-MM-DD/HHMM__<arquivo>/ (crua, tratada, visões) mais antigas que isso são apagadas,
#                         menos a base publicada e a última de cada tipo (WMS, cubagem, ZSD042, VL06O);
#   dias_indice_kpis      linhas dos índices (publicado/historico*.json) mais antigas que isso saem. Até lá a linha de
#                         KPIs fica mesmo sem a pasta da base (a aba Histórico não perde a tendência).
INDICES_HISTORICO = {"historico": "historico.json", PASTA_CUBAGEM: "historico_cubagem.json", PASTA_SAP: "historico_sap.json"}


def _ler_json(arq: Path):
    try:
        return json.loads(arq.read_text("utf-8"))
    except Exception:
        return None


def _data_da_pasta(pasta: Path):
    """AAAA-MM-DD/HHMM__<arquivo> -> datetime da extração (None se o nome não segue o padrão: não é apagada)."""
    try:
        return datetime.strptime(f"{pasta.parent.name} {pasta.name[:4]}", "%Y-%m-%d %H%M")
    except ValueError:
        return None


def _tem_pasta(dados: Path, sub: str, h: dict) -> bool:
    """A pasta completa da base de uma linha do índice ainda existe? (mesma resolução de base_anterior)"""
    if not h.get("pasta"):
        return False
    pasta = Path(h["pasta"])
    pasta = pasta if pasta.is_absolute() else RAIZ / pasta
    if pasta.is_dir():
        return True
    return (dados / sub / str(h.get("data_extracao", ""))[:10] / pasta.name).is_dir()


def _linhas_sem_pasta(dados: Path, sub: str) -> list:
    """Linhas do índice cuja pasta a retenção já apagou: o reprocessamento não as refaz, então são guardadas."""
    idx = _ler_json(dados / "publicado" / INDICES_HISTORICO[sub])
    return [h for h in idx if isinstance(h, dict) and not _tem_pasta(dados, sub, h)] if isinstance(idx, list) else []


def _devolver_linhas(dados: Path, sub: str, linhas: list):
    """Devolve ao índice reprocessado as linhas sem pasta (as refeitas, mesma extração e tipo, prevalecem)."""
    if not linhas:
        return
    arq = dados / "publicado" / INDICES_HISTORICO[sub]
    idx = _ler_json(arq) if arq.exists() else []
    idx = idx if isinstance(idx, list) else []
    chave = lambda s: (s.get("data_extracao", ""), s.get("tipo", ""))  # noqa: E731
    tem = {chave(s) for s in idx}
    idx += [h for h in linhas if chave(h) not in tem]
    idx.sort(key=chave)
    salvar_json(idx, arq)


def aplicar_retencao(dados: Path, regras: dict, agora: datetime) -> dict:
    """Apaga do histórico as pastas de bases mais antigas que dias_bases_completas (nunca a publicada nem a última
    de cada tipo) e as linhas dos índices mais antigas que dias_indice_kpis. `agora` sem fuso, horário de Brasília.
    Devolve quanto foi apagado: pastas por árvore do histórico e linhas de índice ('indice_kpis')."""
    cfg = regras.get("retencao_historico") or {}
    apagado = {sub: 0 for sub in INDICES_HISTORICO} | {"indice_kpis": 0}
    dash = _ler_json(dados / "publicado" / "dashboard.json")
    publicada = (dash.get("meta") or {}).get("data_extracao") if isinstance(dash, dict) else None

    if cfg.get("dias_bases_completas") is not None:
        corte = agora - timedelta(days=cfg["dias_bases_completas"])
        for sub in INDICES_HISTORICO:
            raiz = dados / sub
            pastas = sorted(p for p in raiz.glob("*/*") if p.is_dir())   # AAAA-MM-DD/HHMM__ ordena por extração
            ultima = {}   # tipo -> pasta mais recente que o cruzamento usa (com tratada; no SAP, com meta.tipo)
            for p in pastas:
                if not (p / "tratada.csv.gz").exists():
                    continue
                tipo = (_ler_json(p / "meta.json") or {}).get("tipo") if sub == PASTA_SAP else ""
                if tipo is not None:
                    ultima[tipo] = p
            manter = set(ultima.values())
            for p in pastas:
                d = _data_da_pasta(p)
                if d is None or d >= corte or p in manter:
                    continue
                if sub == "historico" and publicada and \
                        ((_ler_json(p / "dashboard.json") or {}).get("meta") or {}).get("data_extracao") == publicada:
                    continue
                shutil.rmtree(p)
                apagado[sub] += 1
            for dia in (raiz.glob("*") if raiz.exists() else []):
                if dia.is_dir() and not any(dia.iterdir()):
                    dia.rmdir()

    if cfg.get("dias_indice_kpis") is not None:
        corte_i = (agora - timedelta(days=cfg["dias_indice_kpis"])).strftime("%Y-%m-%dT%H:%M:%S")
        for nome in INDICES_HISTORICO.values():
            arq = dados / "publicado" / nome
            idx = _ler_json(arq) if arq.exists() else None
            if not isinstance(idx, list):
                continue
            fica = [h for h in idx if not isinstance(h, dict) or str(h.get("data_extracao", "")) >= corte_i
                    or h.get("data_extracao") == publicada]
            if len(fica) != len(idx):
                apagado["indice_kpis"] += len(idx) - len(fica)
                salvar_json(fica, arq)
    return apagado


def versao_site() -> str:
    """Versão do app = hash do que é código (site/, pipeline/, regras). NÃO depende de data nem dos dados
    publicados: publicar uma base nova não muda a versão (e não pede "Nova versão" no painel)."""
    h = hashlib.sha256()
    arqs = sorted(p for p in (RAIZ / "site").rglob("*") if p.is_file()) + sorted((RAIZ / "pipeline").glob("*.py")) \
        + [RAIZ / "config" / "regras.json"] \
        + sorted((RAIZ / "navegantes").glob("*.py")) + [RAIZ / "navegantes" / "regras.json"]
    for f in arqs:
        h.update(f.relative_to(RAIZ).as_posix().encode() + b"\0" + f.read_bytes().replace(b"\r\n", b"\n") + b"\0")
    return h.hexdigest()[:12]


def build_site(destino: Path, dados: Path):
    if destino.exists():
        shutil.rmtree(destino)
    shutil.copytree(RAIZ / "site", destino)
    (destino / "py").mkdir(exist_ok=True)
    shutil.copy(RAIZ / "pipeline" / "cockpit.py", destino / "py" / "cockpit.py")
    shutil.copy(RAIZ / "config" / "regras.json", destino / "py" / "regras.json")
    shutil.copy(RAIZ / "navegantes" / "navegantes.py", destino / "py" / "navegantes.py")
    shutil.copy(RAIZ / "navegantes" / "regras.json", destino / "py" / "navegantes.json")
    if (dados / "publicado").exists():
        shutil.copytree(dados / "publicado", destino / "data", dirs_exist_ok=True)
    (destino / ".nojekyll").write_text("")
    # PWA: a versão do service worker e das URLs dos assets muda só quando o código muda
    v = versao_site()
    sw = destino / "sw.js"
    if sw.exists():
        sw.write_bytes(sw.read_text("utf-8").replace("__VERSAO__", v).encode("utf-8"))
    idx = destino / "index.html"
    if idx.exists():
        html = idx.read_text("utf-8")
        for asset in ("assets/app.css", "assets/app.js", "assets/equipe.js", "assets/pivot.js", "assets/navegantes.js"):
            html = html.replace(f'"{asset}"', f'"{asset}?v={v}"')
        idx.write_bytes(html.encode("utf-8"))   # LF sempre: o hash da CSP do script inline depende dos bytes
    # página da diretoria (/dashboard/): mesmos assets, caminho relativo à pasta
    dash_html = destino / "dashboard" / "index.html"
    if dash_html.exists():
        html = dash_html.read_text("utf-8")
        for asset in ("assets/app.css", "assets/pivot.js", "assets/dashboard.js", "assets/navegantes.js"):
            html = html.replace(f'"../{asset}"', f'"../{asset}?v={v}"')
        dash_html.write_bytes(html.encode("utf-8"))
    try:
        import icones
        icones.gerar(destino / "icons")
    except Exception as e:  # noqa: BLE001
        print(f"⚠ ícones PNG não gerados: {e}")
    print(f"✔ site montado em {destino} (versão {v})")


def processar_navegantes(dados: Path, ler_entrada: bool = True, manter_entrada: bool = False) -> int:
    """Motor de Navegantes (pasta navegantes/), isolado: nada que falhe lá impede Minas Gerais de publicar.
    Devolve quantos arquivos foram rejeitados."""
    try:
        if str(RAIZ / "navegantes") not in sys.path:
            sys.path.append(str(RAIZ / "navegantes"))
        import processar_nvt
        return processar_nvt.processar(dados, registrar_rejeicao, ler_entrada, manter_entrada)
    except Exception as e:  # noqa: BLE001
        print(f"::warning::Navegantes não foi processado: {_motivo(e)}")
        return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--arquivo", nargs="*")
    ap.add_argument("--entrada", default=str(RAIZ / "data" / "entrada"))
    ap.add_argument("--dados", default=str(RAIZ / "data"))
    ap.add_argument("--regras", default=str(RAIZ / "config" / "regras.json"))
    ap.add_argument("--manter-entrada", action="store_true", help="não apaga os arquivos de entrada")
    ap.add_argument("--build-site")
    ap.add_argument("--reprocessar-tudo", action="store_true",
                    help="reaplica as regras atuais em todas as bases cruas do histórico")
    ap.add_argument("--reprocessar-ultima", action="store_true",
                    help="reaplica as regras atuais na base crua mais recente do histórico")
    ap.add_argument("--reprocessar-se-mudou", action="store_true",
                    help="reprocessa todo o histórico se versao_regras ou o hash de pipeline/regras mudaram "
                         "em relação ao que o painel publicado registrou")
    a = ap.parse_args()

    regras = json.loads(Path(a.regras).read_text("utf-8"))
    dados = Path(a.dados)
    arquivos = [Path(p) for p in a.arquivo] if a.arquivo else sorted(
        p for p in Path(a.entrada).glob("*") if p.is_file() and not p.name.startswith(".")
        and p.suffix.lower() in (".csv", ".gz", ".xlsx", ".txt"))

    # antes de MG: um arquivo ruim de Navegantes já entra nos avisos; --arquivo processa só o que foi pedido
    erros_nvt = processar_navegantes(dados, ler_entrada=not a.arquivo, manter_entrada=a.manter_entrada)

    erros_hist: list = []
    if a.reprocessar_se_mudou and not a.reprocessar_tudo and precisa_reprocessar(dados, regras):
        print("↻ regras ou pipeline mudaram desde a última publicação: reprocessando o histórico")
        a.reprocessar_tudo = True
    if a.reprocessar_tudo:
        n = reprocessar_tudo(dados, regras, erros_hist)
        print(f"↻ {n} bases do histórico reprocessadas com as regras atuais ({len(erros_hist)} com erro)")
    if a.reprocessar_ultima and not arquivos and not a.reprocessar_tudo:
        ult = reconstruir_ultima_bruta(dados)
        if ult:
            print(f"↻ reprocessando {ult.name} com as regras atuais")
            arquivos = [ult]
            a.manter_entrada = True

    erros = erros_nvt
    for arq in arquivos:
        try:
            processar_arquivo(arq, regras, dados)
            if not a.arquivo and not a.manter_entrada:
                arq.unlink()
        except Exception as e:  # noqa: BLE001
            erros += 1
            print(f"✖ {arq.name}: {_motivo(e)}", file=sys.stderr)
            print(f"::warning::Arquivo rejeitado {arq.name}: {_motivo(e)}")
            registrar_rejeicao(dados, arq.name, e)
            if not a.arquivo and not a.manter_entrada:
                arq.unlink(missing_ok=True)   # a crua tem dados pessoais: não pode ser commitada

    # base principal nova ou regras novas: refaz o cruzamento com a última cubagem guardada
    if arquivos or a.reprocessar_tudo:
        for f in (recalcular_cubagem, recalcular_sap):
            try:
                f(dados, regras)
            except Exception as e:  # noqa: BLE001
                erros += 1
                print(f"✖ {f.__name__}: {_motivo(e)}", file=sys.stderr)
                registrar_rejeicao(dados, f.__name__, e)
    if not arquivos:
        print("Nenhuma base nova em data/entrada/.")
    aplicar_avisos(dados)
    escrever_painel_diretoria(dados)   # também gera o arquivo na 1ª vez, com a base já publicada
    try:   # retenção não pode impedir a publicação
        apagado = aplicar_retencao(dados, regras, datetime.now(cockpit.TZ_BR).replace(tzinfo=None))
        if any(apagado.values()):
            print(f"retenção do histórico (apagado): {apagado}")
    except Exception as e:  # noqa: BLE001
        print(f"::warning::Retenção do histórico falhou: {_motivo(e)}")
    if a.build_site:
        build_site(Path(a.build_site), dados)
    if erros:
        print(f"⚠ {erros} arquivo(s) rejeitado(s); o restante foi processado.", file=sys.stderr)
    # arquivos explícitos (uso local) mantêm o código de saída de erro; no pipeline um arquivo ruim não trava o resto
    sys.exit(1 if erros and (a.arquivo or a.manter_entrada) else 0)


if __name__ == "__main__":
    main()

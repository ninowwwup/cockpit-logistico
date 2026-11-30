"""
Cockpit Logístico — núcleo de tratamento da base Senior WMS.

Este mesmo arquivo roda em dois lugares:
  1. No GitHub Actions (processar.py), para publicar a versão oficial do time.
  2. No navegador (Pyodide), quando alguém importa uma base direto na página.

Assim existe UMA única regra de tratamento. Os parâmetros ficam em config/regras.json.

Entrada : bytes do arquivo exportado do WMS (CSV ; ou , | UTF-8 ou Latin-1 | .gz | .xlsx)
Saídas  : base_tratada (DataFrame) + dashboard (dict JSON-serializável)
"""
from __future__ import annotations

import gzip
import io
import re
import unicodedata
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd

VERSAO_PIPELINE = "1.0.0"
TZ_BR = timezone(timedelta(hours=-3))  # Brasília (sem horário de verão desde 2019)

COLUNAS_ESPERADAS = [
    "Depositante", "Pedido de Venda", "Nota Fiscal", "Classificação Tipo Pedido",
    "Destinatário", "Onda", "Status", "Transportadora", "Carga", "Qtde Uni",
    "Qtde SKU", "Qtde Volume", "Cadastrada em", "Emitido em", "Onda Gerada em",
    "Separado em", "Conferido em", "Faturado em", "Expedido em",
]
COLS_DATA = ["Cadastrada em", "Emitido em", "Onda Gerada em", "Separado em",
             "Conferido em", "Faturado em", "Expedido em"]
COLS_QTD = ["Qtde Uni", "Qtde SKU", "Qtde Volume"]

# Etapas do fluxo para lead time (de -> para)
ETAPAS = [
    ("Cadastro → Onda", "Cadastrada em", "Onda Gerada em"),
    ("Onda → Separado", "Onda Gerada em", "Separado em"),
    ("Separado → Conferido", "Separado em", "Conferido em"),
    ("Conferido → Faturado", "Conferido em", "Faturado em"),
    ("Faturado → Expedido", "Faturado em", "Expedido em"),
    ("Total (Cadastro → Expedido)", "Cadastrada em", "Expedido em"),
]


# ----------------------------------------------------------------------------- utilidades
def normalizar_texto(v) -> str:
    """'Ag. Separação' -> 'AG SEPARACAO' (sem acento, sem pontuação, maiúsculo)."""
    if v is None or (isinstance(v, float) and np.isnan(v)):
        return ""
    s = unicodedata.normalize("NFKD", str(v)).encode("ascii", "ignore").decode()
    s = re.sub(r"[^A-Za-z0-9]+", " ", s).strip().upper()
    return re.sub(r"\s+", " ", s)


def _limpar_nome(v) -> str:
    if v is None or (isinstance(v, float) and np.isnan(v)):
        return ""
    s = re.sub(r"\s+", " ", str(v)).strip()
    return s.rstrip(".").strip().upper()


def extrair_data_exportacao(nome_arquivo: str | None):
    """O WMS nomeia 'Exportacao_<epoch ms>.csv' — esse número é o momento da extração."""
    if not nome_arquivo:
        return None
    m = re.search(r"(\d{13})", nome_arquivo)
    if not m:
        return None
    try:
        dt = datetime.fromtimestamp(int(m.group(1)) / 1000, tz=timezone.utc).astimezone(TZ_BR)
    except (OverflowError, OSError, ValueError):
        return None
    return dt.replace(tzinfo=None) if 2015 <= dt.year <= 2100 else None


# ----------------------------------------------------------------------------- privacidade
def anonimizar_bruta(conteudo: bytes, nome_arquivo: str = "", coluna: str = "Destinatário"):
    """Esvazia a coluna de nome do cliente mantendo TODO o resto da base crua igual
    (mesmas colunas, separador, codificação, quebras de linha e valores).
    Retorna (bytes, nome_arquivo). Arquivos .xlsx são convertidos para CSV (;)."""
    import csv
    if conteudo[:2] == b"\x1f\x8b":
        conteudo = gzip.decompress(conteudo)
        nome_arquivo = re.sub(r"\.gz$", "", nome_arquivo or "", flags=re.I)
    if conteudo[:2] == b"PK" or (nome_arquivo or "").lower().endswith((".xlsx", ".xls")):
        df = pd.read_excel(io.BytesIO(conteudo), dtype=str)
        if coluna in df.columns:
            df[coluna] = ""
        nome = re.sub(r"\.xlsx?$", ".csv", nome_arquivo or "base.xlsx", flags=re.I)
        return df.to_csv(index=False, sep=";").encode("utf-8-sig"), nome
    enc = "utf-8"
    for e in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            texto = conteudo.decode(e); enc = e; break
        except UnicodeDecodeError:
            continue
    fim = "\r\n" if "\r\n" in texto[:5000] else "\n"
    primeira = texto.split("\n", 1)[0]
    sep = ";" if primeira.count(";") > primeira.count(",") else ","
    linhas = list(csv.reader(io.StringIO(texto, newline=""), delimiter=sep))
    if not linhas:
        return conteudo, nome_arquivo
    cab = [re.sub(r"\s+", " ", c).strip() for c in linhas[0]]
    if coluna not in cab:
        return conteudo, nome_arquivo
    i = cab.index(coluna)
    for r in linhas[1:]:
        if len(r) > i:
            r[i] = ""
    out = io.StringIO(newline="")
    csv.writer(out, delimiter=sep, lineterminator=fim).writerows(linhas)
    txt = out.getvalue()
    if not texto.endswith(("\n", "\r")):
        txt = txt[: -len(fim)]
    return txt.encode("utf-8-sig" if enc == "utf-8-sig" else enc), nome_arquivo


# ----------------------------------------------------------------------------- leitura
def ler_base(conteudo: bytes, nome_arquivo: str = "") -> pd.DataFrame:
    if conteudo[:2] == b"\x1f\x8b":  # gzip
        conteudo = gzip.decompress(conteudo)
        nome_arquivo = re.sub(r"\.gz$", "", nome_arquivo or "", flags=re.I)

    if conteudo[:2] == b"PK" or (nome_arquivo or "").lower().endswith((".xlsx", ".xls")):
        df = pd.read_excel(io.BytesIO(conteudo), dtype=str)
    else:
        texto = None
        for enc in ("utf-8-sig", "cp1252", "latin-1"):
            try:
                texto = conteudo.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        primeira = texto.split("\n", 1)[0]
        sep = ";" if primeira.count(";") > primeira.count(",") else ","
        df = pd.read_csv(io.StringIO(texto), sep=sep, dtype=str, keep_default_na=True)

    df.columns = [re.sub(r"\s+", " ", str(c)).strip() for c in df.columns]
    faltando = [c for c in COLUNAS_ESPERADAS if c not in df.columns]
    if faltando:
        raise ValueError(
            "Arquivo não parece ser a exportação do Senior WMS. Colunas ausentes: "
            + ", ".join(faltando)
        )
    return df


# ----------------------------------------------------------------------------- tratamento
def _mapas(regras: dict):
    dep_canal = {d.upper(): canal for canal, deps in regras["canais"].items() for d in deps}
    st_map = {}
    for cockpit, lista in regras["status_cockpit"].items():
        for s in lista:
            st_map[normalizar_texto(s)] = cockpit
    return dep_canal, st_map


def tratar(df_bruto: pd.DataFrame, regras: dict, nome_arquivo: str = ""):
    """Aplica as regras e devolve (base_tratada, relatorio_qualidade, data_extracao)."""
    dep_canal, st_map = _mapas(regras)
    df = df_bruto.copy()
    q = {"linhas_lidas": int(len(df))}

    # Tipos
    for c in COLS_DATA:
        s = df[c].astype("string").str.strip()
        d = pd.to_datetime(s, format="%d/%m/%Y %H:%M:%S", errors="coerce")
        faltou = d.isna() & s.notna() & (s != "")
        if faltou.any():
            d = d.fillna(pd.to_datetime(s.where(faltou), dayfirst=True, errors="coerce"))
        df[c] = d
    for c in COLS_QTD:
        df[c] = pd.to_numeric(df[c], errors="coerce").fillna(0).astype(int)

    # Centro / Depósito a partir de "B124_B110 - MIDEA"
    partes = df["Classificação Tipo Pedido"].astype("string").str.extract(
        r"^\s*(B\d+)\s*_\s*(B\d+)\s*-?\s*(.*)$"
    )
    df["Centro"] = partes[0].str.upper()
    df["Depósito"] = partes[1].str.upper()
    df["Tipo Pedido"] = partes[2].str.strip()
    df["Canal"] = df["Depósito"].map(dep_canal)

    df["Transportadora"] = df["Transportadora"].map(_limpar_nome).replace("", pd.NA)
    df["Status WMS"] = df["Status"].astype("string").str.strip().str.upper()
    df["Status Cockpit"] = df["Status"].map(lambda s: st_map.get(normalizar_texto(s)))

    # ---- Regras de exclusão (contabilizadas para o painel de qualidade)
    excl_transp = {normalizar_texto(t) for t in regras.get("transportadoras_excluidas", [])}
    m_proprio = df["Transportadora"].map(normalizar_texto).isin(excl_transp)
    m_sem_class = df["Depósito"].isna()
    m_outro_dep = df["Depósito"].notna() & df["Canal"].isna()

    q["removido_transportadora_excluida"] = int(m_proprio.sum())
    q["removido_sem_classificacao"] = int((m_sem_class & ~m_proprio).sum())
    outros = df.loc[m_outro_dep & ~m_proprio, "Classificação Tipo Pedido"].value_counts()
    q["removido_outros_depositos"] = {str(k): int(v) for k, v in outros.items()}

    df = df[~(m_proprio | m_sem_class | m_outro_dep)].copy()

    # Duplicidades de pedido (mantém a ocorrência mais recente)
    dup = df["Pedido de Venda"].duplicated(keep="last")
    q["pedidos_duplicados_removidos"] = int(dup.sum())
    df = df[~dup]

    nao_mapeado = df.loc[df["Status Cockpit"].isna(), "Status WMS"].value_counts()
    q["status_nao_mapeados"] = {str(k): int(v) for k, v in nao_mapeado.items()}
    df["Status Cockpit"] = df["Status Cockpit"].fillna("0. Status não mapeado")

    # Consistência temporal (informativa, não remove)
    inc = {}
    for nome, a, b in ETAPAS[:-1]:
        n = int((df[b] < df[a]).sum())
        if n:
            inc[nome] = n
    q["inconsistencias_datas"] = inc
    q["linhas_tratadas"] = int(len(df))

    data_ext = extrair_data_exportacao(nome_arquivo)
    q["data_extracao_origem"] = "nome do arquivo" if data_ext else "maior data da base"
    if data_ext is None:
        data_ext = pd.concat([df[c] for c in COLS_DATA]).max().to_pydatetime()

    ordem = ["Canal", "Centro", "Depósito", "Tipo Pedido", "Pedido de Venda", "Nota Fiscal",
             "Status WMS", "Status Cockpit", "Transportadora", "Onda", "Carga", "Destinatário",
             *COLS_QTD, *COLS_DATA]
    df = df[ordem].reset_index(drop=True)
    return df, q, data_ext


# ----------------------------------------------------------------------------- agregações
def _d(s: pd.Series) -> pd.Series:
    return s.dt.strftime("%Y-%m-%d")


def _registros(df: pd.DataFrame) -> dict:
    """DataFrame -> formato colunar compacto {cols:[...], rows:[[...]]}."""
    out = df.copy()
    for c in out.columns:
        if pd.api.types.is_datetime64_any_dtype(out[c]):
            out[c] = out[c].dt.strftime("%Y-%m-%dT%H:%M:%S")
    out = out.astype(object).where(out.notna(), None)
    return {"cols": list(out.columns), "rows": out.values.tolist()}


def _stats_horas(s: pd.Series) -> dict:
    s = s.dropna()
    s = s[s >= 0]
    if s.empty:
        return {"n": 0, "mediana": None, "p90": None, "media": None}
    return {"n": int(s.size), "mediana": round(float(s.median()), 2),
            "p90": round(float(s.quantile(0.9)), 2), "media": round(float(s.mean()), 2)}


def construir_dashboard(base: pd.DataFrame, qualidade: dict, data_ext: datetime,
                        regras: dict, nome_arquivo: str = "") -> dict:
    dims = ["Canal", "Centro", "Depósito"]
    abertos_status = regras["status_no_acompanhamento"]
    col_data = regras.get("coluna_data_acompanhamento", "Cadastrada em")
    ref = pd.Timestamp(data_ext)
    dia_ref = ref.normalize()

    b = base.copy()
    b["_dia"] = _d(b[col_data])

    # 1) Acompanhamento Geral (cubo para a dinâmica) -------------------------
    ab = b[b["Status Cockpit"].isin(abertos_status)]
    acomp = (ab.groupby(dims + ["_dia", "Status Cockpit"], dropna=False)
               .size().rename("pedidos").reset_index()
               .rename(columns={"_dia": "data", "Status Cockpit": "status"}))

    # 2) Status atual (todas as etapas, inclusive expedido e cancelado) -------
    status = (b.groupby(dims + ["Status Cockpit", "Status WMS"], dropna=False)
                .agg(pedidos=("Pedido de Venda", "size"), unidades=("Qtde Uni", "sum"),
                     volumes=("Qtde Volume", "sum"))
                .reset_index().rename(columns={"Status Cockpit": "status", "Status WMS": "status_wms"}))

    # 3) Séries diárias por evento ------------------------------------------
    ini = dia_ref - pd.Timedelta(days=int(regras.get("dias_series", 21)) - 1)
    series = []
    eventos = {"Cadastrados": "Cadastrada em", "Ondas geradas": "Onda Gerada em",
               "Separados": "Separado em", "Conferidos": "Conferido em",
               "Faturados": "Faturado em", "Expedidos": "Expedido em"}
    for ev, col in eventos.items():
        x = b[b[col].notna() & (b[col] >= ini)]
        g = (x.assign(data=_d(x[col])).groupby(dims + ["data"], dropna=False)
               .agg(pedidos=("Pedido de Venda", "size"), unidades=("Qtde Uni", "sum"),
                    volumes=("Qtde Volume", "sum")).reset_index())
        g.insert(0, "evento", ev)
        series.append(g)
    series = pd.concat(series, ignore_index=True)

    # 4) Ritmo por hora (dia da extração e véspera) --------------------------
    hora = []
    for ev in ("Cadastrados", "Separados", "Faturados", "Expedidos"):
        col = eventos[ev]
        x = b[b[col].notna() & (b[col] >= dia_ref - pd.Timedelta(days=1))]
        g = (x.assign(data=_d(x[col]), hora=x[col].dt.hour)
               .groupby(dims + ["data", "hora"], dropna=False).size()
               .rename("pedidos").reset_index())
        g.insert(0, "evento", ev)
        hora.append(g)
    hora = pd.concat(hora, ignore_index=True)

    # 5) Lead time das etapas (pedidos expedidos nos últimos N dias) ----------
    n_lt = int(regras.get("dias_leadtime", 7))
    exp = b[b["Expedido em"].notna() & (b["Expedido em"] >= dia_ref - pd.Timedelta(days=n_lt - 1))]
    lead = []
    chaves = [("TODOS", None)] + [(c, ("Canal", c)) for c in regras["ordem_canais"]] + \
             [(d, ("Depósito", d)) for d in sorted(b["Depósito"].dropna().unique())]
    for chave, filtro in chaves:
        x = exp if filtro is None else exp[exp[filtro[0]] == filtro[1]]
        for nome, a, c in ETAPAS:
            st = _stats_horas((x[c] - x[a]).dt.total_seconds() / 3600)
            lead.append({"chave": chave, "etapa": nome, **st})

    # 6) Transportadoras ------------------------------------------------------
    fat = b[b["Status Cockpit"] == "5. Faturado"]
    aguard = (fat.assign(espera_h=(ref - fat["Faturado em"]).dt.total_seconds() / 3600)
                 .groupby(dims + ["Transportadora"], dropna=False)
                 .agg(aguardando_coleta=("Pedido de Venda", "size"),
                      volumes=("Qtde Volume", "sum"),
                      espera_max_h=("espera_h", "max"),
                      espera_media_h=("espera_h", "mean")).reset_index())
    exp7 = b[b["Expedido em"].notna() & (b["Expedido em"] >= dia_ref - pd.Timedelta(days=6))]
    exp7 = (exp7.assign(h=(exp7["Expedido em"] - exp7["Faturado em"]).dt.total_seconds() / 3600)
                .groupby(dims + ["Transportadora"], dropna=False)
                .agg(expedidos_7d=("Pedido de Venda", "size"), volumes_7d=("Qtde Volume", "sum"),
                     fat_exp_mediana_h=("h", "median")).reset_index())
    transp = aguard.merge(exp7, on=dims + ["Transportadora"], how="outer")
    for c in ("espera_max_h", "espera_media_h", "fat_exp_mediana_h"):
        transp[c] = transp[c].round(1)

    # 7) Pedidos em aberto (detalhe para aging e drill-down) ------------------
    priv = regras.get("privacidade", {})
    pedidos = None
    if priv.get("publicar_lista_pedidos_abertos", True):
        cols = ["Canal", "Centro", "Depósito", "Pedido de Venda", "Nota Fiscal", "Status WMS",
                "Status Cockpit", "Transportadora", "Onda", "Carga", "Qtde Uni", "Qtde SKU",
                "Qtde Volume", "Cadastrada em", "Onda Gerada em", "Separado em",
                "Conferido em", "Faturado em"]
        if not priv.get("remover_destinatario_na_publicacao", True):
            cols.insert(6, "Destinatário")
        pedidos = _registros(ab[cols].sort_values("Cadastrada em"))

    # 8) KPIs consolidados -----------------------------------------------------
    def conta(m):
        return int(m.sum())
    hoje = lambda col: b[col].notna() & (b[col] >= dia_ref)
    kpis = {
        "backlog_operacao": conta(b["Status Cockpit"].isin(abertos_status[:4])),
        "aguardando_coleta": conta(b["Status Cockpit"] == "5. Faturado"),
        "cadastrados_hoje": conta(hoje("Cadastrada em")),
        "faturados_hoje": conta(hoje("Faturado em")),
        "expedidos_hoje": conta(hoje("Expedido em")),
        "cancelados": conta(b["Status Cockpit"] == "7. Cancelado"),
    }

    return {
        "meta": {
            "versao_pipeline": VERSAO_PIPELINE,
            "versao_regras": regras.get("versao_regras"),
            "arquivo": nome_arquivo,
            "data_extracao": ref.strftime("%Y-%m-%dT%H:%M:%S"),
            "processado_em": datetime.now(TZ_BR).strftime("%Y-%m-%dT%H:%M:%S"),
            "periodo_base": {
                "inicio": b["Cadastrada em"].min().strftime("%Y-%m-%dT%H:%M:%S"),
                "fim": b["Cadastrada em"].max().strftime("%Y-%m-%dT%H:%M:%S"),
            },
        },
        "qualidade": qualidade,
        "regras": {k: regras[k] for k in ("canais", "ordem_canais", "status_cockpit",
                                         "status_no_acompanhamento", "transportadoras_excluidas",
                                         "faixas_aging_horas", "flag_atualizacao_horas",
                                         "dias_leadtime")},
        "kpis": kpis,
        "acompanhamento": _registros(acomp),
        "status": _registros(status),
        "series": _registros(series),
        "hora": _registros(hora),
        "leadtime": lead,
        "transportadoras": _registros(transp),
        "pedidos_abertos": pedidos,
    }


def base_para_publicar(base: pd.DataFrame, regras: dict) -> pd.DataFrame:
    if regras.get("privacidade", {}).get("remover_destinatario_na_publicacao", True):
        return base.drop(columns=["Destinatário"])
    return base


def processar(conteudo: bytes, nome_arquivo: str, regras: dict):
    """Ponto de entrada único: bytes -> (base_tratada, dashboard_dict)."""
    bruto = ler_base(conteudo, nome_arquivo)
    base, qualidade, data_ext = tratar(bruto, regras, nome_arquivo)
    dash = construir_dashboard(base, qualidade, data_ext, regras, nome_arquivo)
    return base, dash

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
# Data de referência do pedido (início da contagem de idade, prazo e lead time), derivada por canal
# (regras.json › data_referencia_por_canal): E-COMMERCE = 'Emitido em' (só data), LOJAS/GARANTIA = 'Cadastrada em'.
COL_REF = "Data referência"

# Etapas do fluxo para lead time (de -> para)
ETAPAS = [
    ("Referência → Onda", COL_REF, "Onda Gerada em"),
    ("Onda → Separado", "Onda Gerada em", "Separado em"),
    ("Separado → Conferido", "Separado em", "Conferido em"),
    ("Conferido → Faturado", "Conferido em", "Faturado em"),
    ("Faturado → Expedido", "Faturado em", "Expedido em"),
    ("Total (Referência → Expedido)", COL_REF, "Expedido em"),
]


def parse_data_wms(serie: pd.Series) -> pd.Series:
    """Data/hora do WMS como texto -> datetime. Regra: texto ISO ('2026-05-12 00:00:00', como o pandas lê as
    células de data do .xlsx) é ANO-MÊS-DIA; texto com '/' é DIA/MÊS/ANO ('12/05/2026 10:00:00', CSV do WMS).
    Nunca se aplica dayfirst a texto ISO (trocaria dia e mês quando o dia é <= 12). Ilegível vira NaT."""
    s = serie.astype("string").str.strip()
    iso = s.str.match(r"^\d{4}-\d{2}-\d{2}", na=False)
    d = pd.to_datetime(s.where(iso), format="ISO8601", errors="coerce")
    br = s.notna() & (s != "") & ~iso
    if br.any():
        b = pd.to_datetime(s.where(br), format="%d/%m/%Y %H:%M:%S", errors="coerce")
        faltou = br & b.isna()
        if faltou.any():   # só data, ou 'dd.mm.aaaa': dia primeiro
            b = b.fillna(pd.to_datetime(s.where(faltou), dayfirst=True, errors="coerce"))
        d = d.fillna(b)
    return d


def aplicar_data_referencia(df: pd.DataFrame, regras: dict) -> tuple[pd.DataFrame, pd.Series]:
    """Acrescenta (ou refaz) a coluna 'Data referência' por canal. Devolve (df, caiu_no_cadastro).

    Canal -> coluna de data em regras['data_referencia_por_canal'] (padrão: 'data_referencia_padrao', 'Cadastrada em').
    Se a coluna do canal está vazia no pedido, usa 'Cadastrada em'; `caiu_no_cadastro` marca esses pedidos."""
    cfg = regras.get("data_referencia_por_canal") or {}
    padrao = regras.get("data_referencia_padrao", "Cadastrada em")
    df = df.copy()
    cad = df["Cadastrada em"]
    ref = cad.copy()
    caiu = pd.Series(False, index=df.index)
    canal = df["Canal"] if "Canal" in df.columns else pd.Series(pd.NA, index=df.index)
    col_do_canal = canal.map(lambda c: cfg.get(c, padrao) if isinstance(c, str) else padrao)
    for nome in set(col_do_canal.dropna()):
        if nome not in df.columns or nome == "Cadastrada em":
            continue
        m = col_do_canal == nome
        ref = ref.where(~m, df[nome])
        vazio = m & df[nome].isna() & cad.notna()
        ref = ref.where(~vazio, cad)
        caiu |= vazio
    df[COL_REF] = ref
    return df, caiu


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
# O repositório e o site são públicos. Tudo o que é guardado ou publicado a partir de uma exportação passa por
# UMA função (`anonimizar`), no pipeline e no navegador, com os mesmos argumentos: LISTA BRANCA de colunas
# (regras.json › colunas_publicaveis). O que não está na lista é descartado, não esvaziado: coluna nova ou
# desconhecida do WMS/SAP nunca chega ao git.
MARCADOR_CLIENTE = "(CLIENTE)"
COLUNAS_CUBAGEM_PUBLICAVEIS = ["Pedido de Venda", "Nota Fiscal", "Carga", "Cubagem (m³)", "Transportadora",
                               "Status da Nota Fiscal", "Cadastrada em"]
COLUNAS_ZSD042_PUBLICAVEIS = ["Remessa", "Tipo de Lista", "Data de criação", "Criado em", "Hora da criação",
                              "Canal distribuição", "Qtd.remessa", "Tipo doc.vendas", "Nome.1", "Transportadora",
                              "Incoterms", "Incoterm", "Escritório de vendas", "Centro", "Depósito",
                              "Bloq.Fat.Fornecimento"]
COLUNAS_VL06O_PUBLICAVEIS = ["Remessa", "St.mov.mercadorias", "Canal distribuição", "Qtd.remessa", "Centro",
                             "Depósito", "Data SM"]
PUBLICAVEIS_PADRAO = {"base": COLUNAS_ESPERADAS, "cubagem": COLUNAS_CUBAGEM_PUBLICAVEIS,
                      "sap_zsd042": COLUNAS_ZSD042_PUBLICAVEIS, "sap_vl06o": COLUNAS_VL06O_PUBLICAVEIS}


def colunas_publicaveis(regras: dict | None, tipo: str) -> list:
    """Lista branca de colunas da base crua do `tipo` ('base', 'cubagem', 'sap_zsd042', 'sap_vl06o')."""
    lista = ((regras or {}).get("colunas_publicaveis") or {}).get(tipo)
    return list(lista) if lista else list(PUBLICAVEIS_PADRAO[tipo])


def _nomes_unicos(cab: list) -> list:
    """Cabeçalhos repetidos ficam como o pandas lê: 'Nome', 'Nome.1', 'Nome.2'."""
    vistos: dict = {}
    out = []
    for c in cab:
        n = vistos.get(c, 0)
        vistos[c] = n + 1
        out.append(c if n == 0 else f"{c}.{n}")
    return out


def _anonimizar_tabela(conteudo: bytes, nome_arquivo: str, manter, mutar=None):
    """Mantém só as colunas cujo nome (sem acento/pontuação/caixa) está em `manter`; o resto é descartado.
    `mutar(cabecalho, linhas)` altera as linhas mantidas no lugar. CSV: preserva separador, codificação e quebra de
    linha. .xlsx vira CSV (;). Retorna (bytes, nome_arquivo)."""
    import csv
    permitido = {normalizar_texto(c) for c in manter}
    if conteudo[:2] == b"\x1f\x8b":
        conteudo = gzip.decompress(conteudo)
        nome_arquivo = re.sub(r"\.gz$", "", nome_arquivo or "", flags=re.I)
    xlsx = conteudo[:2] == b"PK" or (nome_arquivo or "").lower().endswith((".xlsx", ".xls"))
    enc, sep, fim, texto = "utf-8-sig", ";", "\n", ""
    if xlsx:
        df = pd.read_excel(io.BytesIO(conteudo), dtype=str)
        cab = [re.sub(r"\s+", " ", str(c)).strip() for c in df.columns]
        linhas = df.astype(object).where(df.notna(), "").values.tolist()
        nome_arquivo = re.sub(r"\.xlsx?$", ".csv", nome_arquivo or "base.xlsx", flags=re.I)
    else:
        enc = "utf-8"
        for e in ("utf-8-sig", "cp1252", "latin-1"):
            try:
                texto = conteudo.decode(e); enc = e; break
            except UnicodeDecodeError:
                continue
        fim = "\r\n" if "\r\n" in texto[:5000] else "\n"
        primeira = texto.split("\n", 1)[0]
        sep = ";" if primeira.count(";") > primeira.count(",") else ","
        todas = list(csv.reader(io.StringIO(texto, newline=""), delimiter=sep))
        if not todas:
            return b"", nome_arquivo
        cab, linhas = [re.sub(r"\s+", " ", c).strip() for c in todas[0]], todas[1:]
        if cab and cab[0].startswith("\ufeff"):
            cab[0] = cab[0].lstrip("\ufeff")
    cab = _nomes_unicos(cab)
    idx = [i for i, c in enumerate(cab) if normalizar_texto(c) in permitido]
    cab_out = [cab[i] for i in idx]
    linhas_out = [[("" if i >= len(r) or r[i] is None else str(r[i])) for i in idx] for r in linhas]
    if mutar:
        mutar(cab_out, linhas_out)
    out = io.StringIO(newline="")
    csv.writer(out, delimiter=sep, lineterminator=fim).writerows([cab_out, *linhas_out])
    txt = out.getvalue()
    if not xlsx and texto and not texto.endswith(("\n", "\r")) and linhas_out:
        txt = txt[: -len(fim)]
    return txt.encode("utf-8-sig" if enc == "utf-8-sig" else enc), nome_arquivo


def anonimizar_bruta(conteudo: bytes, nome_arquivo: str = "", coluna: str = "Destinatário",
                     manter_transportadoras: set | None = None, manter_destinatarios: set | None = None,
                     colunas=None, marcador: str = MARCADOR_CLIENTE):
    """Base crua do Acompanhamento Geral para o repositório público: só as colunas da lista branca (`colunas`,
    por padrão as 19 colunas que o pipeline lê). Na coluna `coluna` (Destinatário) o nome do cliente vira o
    `marcador`; só o destinatário INTERNO (`manter_destinatarios`) de uma transferência (transportadora em
    `manter_transportadoras`, ex. O PROPRIO) é mantido. Sem lista de internos, ninguém é interno (fail-closed).
    Destinatário já vazio continua vazio. Reprocessar a crua anonimizada dá o mesmo resultado que a original."""
    transf = {normalizar_texto(t) for t in (manter_transportadoras or ())}
    internos = {normalizar_texto(d) for d in (manter_destinatarios or ())}
    alvo = normalizar_texto(coluna)

    def mutar(cab, linhas):
        norm = [normalizar_texto(c) for c in cab]
        if alvo not in norm:
            return
        i = norm.index(alvo)
        it = norm.index("TRANSPORTADORA") if "TRANSPORTADORA" in norm else None
        for r in linhas:
            if not _limpar_nome(r[i]):
                r[i] = ""
                continue
            eh_transf = it is not None and normalizar_texto(_limpar_nome(r[it])) in transf if transf else False
            if not (eh_transf and normalizar_texto(_limpar_nome(r[i])) in internos):
                r[i] = marcador
    return _anonimizar_tabela(conteudo, nome_arquivo, colunas if colunas is not None else COLUNAS_ESPERADAS, mutar)


def anonimizar_cubagem(conteudo: bytes, nome_arquivo: str = "", regras: dict | None = None):
    """Cubagem crua para o repositório público: só a lista branca (sem cliente, CNPJ, cidade/UF, valor da NF,
    observação, usuário...). Retorna (bytes, nome_arquivo); .xlsx vira CSV (;)."""
    return _anonimizar_tabela(conteudo, nome_arquivo, colunas_publicaveis(regras, "cubagem"))


def anonimizar_sap(conteudo: bytes, nome_arquivo: str = "", regras: dict | None = None, tipo: str | None = None):
    """ZSD042 / VL06O cruas para o repositório público: só a lista branca da base (sem cliente, preço, recebedor,
    usuário, região...). A transportadora (`Nome.1`) fica. Retorna (bytes, nome_arquivo); .xlsx vira CSV (;)."""
    tipo = tipo or detectar_tipo(conteudo, nome_arquivo)
    if tipo not in ("sap_zsd042", "sap_vl06o"):
        raise ValueError("Arquivo não parece ser a ZSD042 nem a VL06O do SAP.")
    return _anonimizar_tabela(conteudo, nome_arquivo, colunas_publicaveis(regras, tipo))


def anonimizar(conteudo: bytes, nome_arquivo: str, regras: dict, tipo: str | None = None):
    """ÚNICO ponto de anonimização de qualquer exportação (WMS, cubagem, ZSD042, VL06O), usado pelo pipeline e
    pelo navegador com os mesmos argumentos. Retorna (bytes, nome_arquivo)."""
    tipo = tipo or detectar_tipo(conteudo, nome_arquivo)
    if tipo == "cubagem":
        return anonimizar_cubagem(conteudo, nome_arquivo, regras)
    if tipo.startswith("sap_"):
        return anonimizar_sap(conteudo, nome_arquivo, regras, tipo)
    return anonimizar_bruta(
        conteudo, nome_arquivo, manter_transportadoras=set(regras.get("transportadoras_excluidas", [])),
        manter_destinatarios=set(regras.get("destinatarios_internos", [])),
        colunas=colunas_publicaveis(regras, "base"),
        marcador=(regras.get("privacidade") or {}).get("marcador_cliente", MARCADOR_CLIENTE))


# ----------------------------------------------------------------------------- leitura
def _ler_tabela(conteudo: bytes, nome_arquivo: str = "", so_cabecalho: bool = False) -> pd.DataFrame:
    """Lê CSV (; ou ,), .gz ou .xlsx do WMS tudo como texto, com os nomes de coluna limpos."""
    n = 0 if so_cabecalho else None
    if conteudo[:2] == b"\x1f\x8b":  # gzip
        conteudo = gzip.decompress(conteudo)
        nome_arquivo = re.sub(r"\.gz$", "", nome_arquivo or "", flags=re.I)

    if conteudo[:2] == b"PK" or (nome_arquivo or "").lower().endswith((".xlsx", ".xls")):
        df = pd.read_excel(io.BytesIO(conteudo), dtype=str, nrows=n)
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
        df = pd.read_csv(io.StringIO(texto), sep=sep, dtype=str, keep_default_na=True, nrows=n)

    df.columns = [re.sub(r"\s+", " ", str(c)).strip() for c in df.columns]
    return df


def ler_base(conteudo: bytes, nome_arquivo: str = "") -> pd.DataFrame:
    df = _ler_tabela(conteudo, nome_arquivo)
    faltando = [c for c in COLUNAS_ESPERADAS if c not in df.columns]
    if faltando:
        raise ValueError(
            "Arquivo não parece ser a exportação do Senior WMS. Colunas ausentes: "
            + ", ".join(faltando)
        )
    return df


def detectar_tipo(conteudo: bytes, nome_arquivo: str = "") -> str:
    """'cubagem' (Acompanhamento Saída por Nota Fiscal: tem a coluna 'Cubagem (m³)'), 'sap_zsd042',
    'sap_vl06o' ou 'base' (Acompanhamento Geral). Decide só pelo cabeçalho, nunca pelo nome do arquivo."""
    try:
        cols = _ler_tabela(conteudo, nome_arquivo, so_cabecalho=True).columns
    except Exception:
        return "base"  # deixa o leitor da base principal dar a mensagem de erro
    nomes = {normalizar_texto(c) for c in cols}
    if "CUBAGEM M3" in nomes:
        return "cubagem"
    # bases do SAP: reconhecidas pelas colunas (ZSD042: Tipo de Lista + Canal distribuição; VL06O: St.mov.mercadorias)
    if {"REMESSA", "TIPO DE LISTA", "CANAL DISTRIBUICAO"} <= nomes:
        return "sap_zsd042"
    if {"REMESSA", "ST MOV MERCADORIAS"} <= nomes:
        return "sap_vl06o"
    return "base"


NOMES_TIPO = {
    "base": "Acompanhamento Geral (WMS)",
    "cubagem": "Cubagem (WMS)",
    "sap_zsd042": "ZSD042 (SAP)",
    "sap_vl06o": "VL06O (SAP)",
}
_BOTAO_TIPO = {"base": "Acompanhamento Geral", "cubagem": "Cubagem", "sap_zsd042": "ZSD042", "sap_vl06o": "VL06O"}
_COLUNAS_TIPO = {
    "base": "as colunas do Acompanhamento Geral",
    "cubagem": "a coluna Cubagem (m³)",
    "sap_zsd042": "as colunas Remessa, Tipo de Lista e Canal distribuição",
    "sap_vl06o": "as colunas Remessa e St.mov.mercadorias",
}


# Navegantes (CD B127) tem motor e aba próprios (navegantes/): a ZSD042/ZSD039 só de lá não entra em Minas Gerais.
# A VL06O NÃO é conferida: a de MG traz linhas B127 legitimamente.
CENTRO_NAVEGANTES = "B127"
MSG_NAVEGANTES = f"Esta base é de Navegantes (centro {CENTRO_NAVEGANTES}): importe pela aba Navegantes."
_COLUNAS_NAVEGANTES = ({"REMESSA", "TIPO DE LISTA", "CANAL DISTRIBUICAO", "CENTRO"},    # ZSD042
                       {"DOC EXPED", "NO DA DT", "CENTRO"})                             # ZSD039


def eh_base_navegantes(conteudo: bytes, nome_arquivo: str = "") -> bool:
    """ZSD042 ou ZSD039 em que TODAS as linhas com Centro são de Navegantes (a mista continua aceita)."""
    try:
        cols = _ler_tabela(conteudo, nome_arquivo, so_cabecalho=True).columns
        nomes = {normalizar_texto(c) for c in cols}
        if not any(assinatura <= nomes for assinatura in _COLUNAS_NAVEGANTES):
            return False
        df = _ler_tabela(conteudo, nome_arquivo)
        centro = df[_achar_col(df, ["Centro"])].dropna().astype(str).str.strip().str.upper()
        centros = set(centro) - {""}
    except Exception:
        return False   # deixa o leitor da base dar a mensagem de erro
    return centros == {CENTRO_NAVEGANTES}


def validar_tipo(conteudo: bytes, nome_arquivo: str, esperado: str) -> tuple[str, str | None]:
    """Confere se o arquivo É a base escolhida no botão de importação (mesma detecção por colunas).
    Devolve (tipo_detectado, mensagem_de_erro); mensagem None = arquivo correto, pode importar."""
    if esperado not in NOMES_TIPO:
        raise ValueError(f"Tipo de base desconhecido: {esperado}")
    detectado = detectar_tipo(conteudo, nome_arquivo)
    if eh_base_navegantes(conteudo, nome_arquivo):
        return detectado, MSG_NAVEGANTES
    if detectado == esperado:
        return detectado, None
    if detectado == "base":
        return detectado, (f"Este arquivo não parece ser {NOMES_TIPO[esperado]}: não encontrei {_COLUNAS_TIPO[esperado]}. "
                           f"Confira se exportou a base certa e se escolheu o botão {_BOTAO_TIPO[esperado]}.")
    return detectado, (f"Este arquivo parece ser {NOMES_TIPO[detectado]}, não {NOMES_TIPO[esperado]} "
                       f"— use o botão {_BOTAO_TIPO[detectado]}.")


# ----------------------------------------------------------------------------- tratamento
def _duplicado_ultimo(s: pd.Series) -> pd.Series:
    """Duplicado de pedido (mantém a última ocorrência). Pedido vazio/NaN nunca é duplicado: são pedidos
    distintos sem chave, não o mesmo pedido repetido."""
    t = s.astype("string").str.strip()
    return t.duplicated(keep="last") & t.notna() & (t != "")


def _mapas(regras: dict):
    dep_canal = {d.upper(): canal for canal, deps in regras["canais"].items() for d in deps}
    st_map = {}
    for cockpit, lista in regras["status_cockpit"].items():
        for s in lista:
            st_map[normalizar_texto(s)] = cockpit
    return dep_canal, st_map


def mapas_canal(regras: dict) -> tuple[dict, dict]:
    """(centro -> canal, depósito -> canal). O centro manda; o mapa de depósitos ('canais') só vale para centro
    que não está em 'centros_por_canal'."""
    cen = {c.upper(): canal for canal, cs in (regras.get("centros_por_canal") or {}).items()
           if not canal.startswith("_") and isinstance(cs, list) for c in cs}
    dep = {d.upper(): canal for canal, ds in (regras.get("canais") or {}).items()
           if not canal.startswith("_") and isinstance(ds, list) for d in ds}
    return cen, dep


def definir_canal(centro: pd.Series, deposito: pd.Series, regras: dict) -> tuple[pd.Series, pd.Series, pd.Series]:
    """Canal do pedido do WMS: (0) exceção 'depositos_canal_fixo' (ex. B416 Blue Service → GARANTIA) vale antes de
    tudo; (a) pelo centro ('centros_por_canal'); (b) só se o centro não estiver mapeado, pelo
    depósito ('canais'); (c) senão fica sem canal (fora do escopo). Devolve (canal, origem 'centro'/'deposito'/None,
    canal que o depósito sozinho indicaria). Depósito compartilhado (ex. B137) não está no mapa de depósitos."""
    cen, dep = mapas_canal(regras)
    fixo = {str(k).upper(): v for k, v in (regras.get("depositos_canal_fixo") or {}).items()}
    dep_u = deposito.astype("string").str.upper()
    c_fix = dep_u.map(fixo)
    c_cen = centro.astype("string").str.upper().map(cen)
    c_dep = dep_u.map(dep)
    canal = c_fix.where(c_fix.notna(), c_cen.where(c_cen.notna(), c_dep))
    origem = pd.Series(np.where(c_fix.notna(), "deposito_fixo", np.where(c_cen.notna(), "centro",
                                np.where(c_dep.notna(), "deposito", None))), index=centro.index, dtype=object)
    return canal.astype(object).where(canal.notna(), None), origem, c_dep.astype(object).where(c_dep.notna(), None)


def tratar(df_bruto: pd.DataFrame, regras: dict, nome_arquivo: str = ""):
    """Aplica as regras e devolve (base_tratada, relatorio_qualidade, data_extracao, transferencias).

    Transferências = pedidos das transportadoras excluídas (ex. O PROPRIO), de qualquer depósito,
    com o Destinatário (loja/CD de destino)."""
    _, st_map = _mapas(regras)
    df = df_bruto.copy()
    q = {"linhas_lidas": int(len(df))}

    # Tipos
    for c in COLS_DATA:
        df[c] = parse_data_wms(df[c])
    for c in COLS_QTD:
        df[c] = pd.to_numeric(df[c], errors="coerce").fillna(0).astype(int)

    # Centro / Depósito a partir de "B124_B110 - MIDEA"
    partes = df["Classificação Tipo Pedido"].astype("string").str.extract(
        r"^\s*(B\d+)\s*_\s*(B\d+)\s*-?\s*(.*)$"
    )
    df["Centro"] = partes[0].str.upper()
    df["Depósito"] = partes[1].str.upper()
    df["Tipo Pedido"] = partes[2].str.strip()
    df["Canal"], df["_canal_origem"], df["_canal_dep"] = definir_canal(df["Centro"], df["Depósito"], regras)
    df, _ = aplicar_data_referencia(df, regras)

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
    outros = (df["Centro"].astype(str) + "_" + df["Depósito"].astype(str))[m_outro_dep & ~m_proprio].value_counts()
    q["removido_outros_depositos"] = {str(k): int(v) for k, v in outros.items()}

    # pedidos fora do escopo do Cockpit (outro depósito / sem classificação): o cruzamento com o SAP precisa
    # saber que existem no WMS para não os tratar como "pendentes de integração"
    fora = _chave_doc(df.loc[(m_outro_dep | m_sem_class) & ~m_proprio, "Pedido de Venda"]).dropna()
    q["pedidos_fora_do_escopo"] = sorted(set(fora))[:50000]

    transf = df[m_proprio].copy()
    df_bruto_datas = df[COLS_DATA]  # inclui transferências (para a data de extração de reserva)
    df = df[~(m_proprio | m_sem_class | m_outro_dep)].copy()

    # Duplicidades de pedido (mantém a ocorrência mais recente)
    dup = _duplicado_ultimo(df["Pedido de Venda"])
    q["pedidos_duplicados_removidos"] = int(dup.sum())
    df = df[~dup]

    # Origem do canal e onde o depósito sozinho indicaria outro canal (conferência da regra do centro)
    q["canal_origem"] = {k: int((df["_canal_origem"] == k).sum()) for k in ("deposito_fixo", "centro", "deposito")}
    par = df["Centro"].astype(str) + "_" + df["Depósito"].astype(str)
    por_centro = df["_canal_origem"] == "centro"
    div = por_centro & df["_canal_dep"].notna() & (df["_canal_dep"] != df["Canal"])
    q["canal_por_deposito_divergente"] = {str(k): int(v) for k, v in par[div].value_counts().items()}
    sem_dep = por_centro & df["_canal_dep"].isna()
    q["canal_deposito_sem_canal_proprio"] = {str(k): int(v) for k, v in par[sem_dep].value_counts().items()}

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

    # Data de referência: pedidos cujo 'Emitido em' veio vazio e caíram para 'Cadastrada em' (por canal)
    _, caiu = aplicar_data_referencia(df, regras)
    q["data_referencia_fallback"] = {str(k): int(v) for k, v in df.loc[caiu, "Canal"].value_counts().items()}
    cfg_ref = regras.get("data_referencia_por_canal") or {}
    q["data_referencia_coluna"] = {c: cfg_ref.get(c, regras.get("data_referencia_padrao", "Cadastrada em"))
                                   for c in regras.get("ordem_canais", [])}

    data_ext = extrair_data_exportacao(nome_arquivo)
    q["data_extracao_origem"] = "nome do arquivo" if data_ext else "maior data da base"
    if data_ext is None:
        todas = pd.concat([df_bruto_datas[c] for c in COLS_DATA]).max()
        data_ext = (todas if pd.notna(todas) else pd.Timestamp(datetime.now(TZ_BR).replace(tzinfo=None))).to_pydatetime()

    ordem = ["Canal", "Centro", "Depósito", "Tipo Pedido", "Pedido de Venda", "Nota Fiscal",
             "Status WMS", "Status Cockpit", "Transportadora", "Onda", "Carga", "Destinatário",
             *COLS_QTD, *COLS_DATA, COL_REF]
    df = df[ordem].reset_index(drop=True)
    transf["Status Cockpit"] = transf["Status Cockpit"].fillna("0. Status não mapeado")
    transf["Centro"] = transf["Centro"].fillna("Sem classificação")
    transf["Depósito"] = transf["Depósito"].fillna("–")
    transf = transf[~_duplicado_ultimo(transf["Pedido de Venda"])]
    transf = transf[ordem].reset_index(drop=True)
    return df, q, data_ext, transf


# ----------------------------------------------------------------------------- prazo por canal
ABERTAS_PRAZO = ("1.", "2.", "3.", "4.")   # etapas ainda não faturadas
FATURADAS_PRAZO = ("5.", "6.")             # faturado aguardando coleta e expedido


def classificar_prazo(base: pd.DataFrame, regras: dict, ref) -> pd.DataFrame:
    """Acrescenta 'Prazo (h)', 'Limite prazo' e 'Situação prazo' (data de referência → faturamento, horas corridas).

    Abertos (etapas 1–4): No prazo / Em risco (idade ≥ prazo_risco_pct do prazo) / Atrasado (idade > prazo).
    Sem data de referência → sem situação.
    Faturados (etapas 5–6): Faturado no prazo / Faturado fora do prazo; sem data → Sem data de faturamento.
    Cancelados e status não mapeados ficam sem situação."""
    b = base.copy()
    prazos = regras.get("prazos_faturamento_horas", {})
    risco = float(regras.get("prazo_risco_pct", 0.75))
    ref = pd.Timestamp(ref)
    b["Prazo (h)"] = b["Canal"].map(prazos).astype("float")
    if COL_REF not in b.columns:
        b, _ = aplicar_data_referencia(b, regras)
    b["Limite prazo"] = b[COL_REF] + pd.to_timedelta(b["Prazo (h)"], unit="h")
    etapa = b["Status Cockpit"].astype(str).str[:2]
    idade = (ref - b[COL_REF]).dt.total_seconds() / 3600
    gasto = (b["Faturado em"] - b[COL_REF]).dt.total_seconds() / 3600
    tem_cad = b[COL_REF].notna()
    aberto = etapa.isin(ABERTAS_PRAZO) & b["Prazo (h)"].notna() & tem_cad
    faturado = etapa.isin(FATURADAS_PRAZO) & b["Prazo (h)"].notna() & tem_cad
    sit = pd.Series(pd.NA, index=b.index, dtype="object")
    sit[aberto] = np.select(
        [idade[aberto] > b.loc[aberto, "Prazo (h)"], idade[aberto] >= risco * b.loc[aberto, "Prazo (h)"]],
        ["Atrasado", "Em risco"], "No prazo")
    com_data = faturado & b["Faturado em"].notna()
    sit[com_data] = np.where(gasto[com_data] <= b.loc[com_data, "Prazo (h)"],
                             "Faturado no prazo", "Faturado fora do prazo")
    sit[faturado & b["Faturado em"].isna()] = "Sem data de faturamento"
    b["Situação prazo"] = sit
    return b


# ----------------------------------------------------------------------------- comparativo entre bases
def ler_tratada(conteudo: bytes) -> pd.DataFrame:
    """Lê a tratada.csv(.gz) publicada (sep ';', datas dd/mm/aaaa hh:mm:ss) de volta para DataFrame."""
    if conteudo[:2] == b"\x1f\x8b":
        conteudo = gzip.decompress(conteudo)
    df = pd.read_csv(io.BytesIO(conteudo), sep=";", dtype=str, encoding="utf-8-sig")
    for c in [*COLS_DATA, COL_REF]:
        if c in df.columns:
            df[c] = pd.to_datetime(df[c], format="%d/%m/%Y %H:%M:%S", errors="coerce")
    return df


def _etapa(s: pd.Series) -> pd.Series:
    return pd.to_numeric(s.astype("string").str.extract(r"^(\d)\.")[0], errors="coerce").fillna(0).astype(int)


NOVO_NA_BASE = "Novo (não estava na anterior)"
FORA_DA_BASE = "Saiu da base"


def comparar_bases(atual: pd.DataFrame, anterior: pd.DataFrame, regras: dict) -> pd.DataFrame:
    """Classifica cada pedido pela mudança entre a base anterior e a atual.

    `atual` já passou por classificar_prazo (usa 'Situação prazo' para 'Travado').
    O status da base anterior é re-mapeado pelas regras atuais a partir do 'Status WMS'."""
    _, st_map = _mapas(regras)
    dims = ["Canal", "Centro", "Depósito"]
    ant = anterior.drop_duplicates("Pedido de Venda", keep="last").copy()
    if COL_REF not in ant.columns:  # tratada antiga, de antes da data de referência por canal
        ant, _ = aplicar_data_referencia(ant, regras)
    remap = ant["Status WMS"].map(lambda x: st_map.get(normalizar_texto(x)))
    ant["Status Cockpit"] = remap.fillna(ant["Status Cockpit"])
    datas = [c for c in [COL_REF, *COLS_DATA] if c in atual.columns and c in ant.columns]
    a = atual[["Pedido de Venda", *dims, "Status WMS", "Status Cockpit", COL_REF, *datas[1:],
               *(["Situação prazo"] if "Situação prazo" in atual.columns else [])]]
    p = ant[["Pedido de Venda", *dims, "Status WMS", "Status Cockpit", *datas]]
    m = a.merge(p, on="Pedido de Venda", how="outer", suffixes=("", "_ant"), indicator=True)
    for d in dims:
        m[d] = m[d].fillna(m[d + "_ant"])

    e_at, e_an = _etapa(m["Status Cockpit"]), _etapa(m["Status Cockpit_ant"])
    mexeu = (m["Status WMS"].fillna("") != m["Status WMS_ant"].fillna(""))
    for c in datas:
        x, y = m[c], m[c + "_ant"]
        mexeu |= ~((x == y) | (x.isna() & y.isna()))
    ambos = m["_merge"] == "both"
    atrasado = m.get("Situação prazo", pd.Series(pd.NA, index=m.index)).eq("Atrasado").fillna(False)
    inicio_atual = atual[COL_REF].min()

    mud = np.select(
        [m["_merge"] == "left_only",
         (m["_merge"] == "right_only") & (m[COL_REF + "_ant"] < inicio_atual),
         m["_merge"] == "right_only",
         ambos & ((e_at == 0) | (e_an == 0)) & mexeu,
         ambos & ((e_at == 0) | (e_an == 0)),
         ambos & e_an.isin([6, 7]) & (e_at == e_an),
         ambos & (e_at == 7),
         ambos & (e_at == 6) & (e_an < 6),
         ambos & (e_at > e_an),
         ambos & (e_at < e_an),
         ambos & mexeu,
         ambos & atrasado],
        ["Entrou", "Saiu da janela", "Não encontrado", "Andou na etapa", "Sem movimento", "Concluído", "Cancelado", "Expedido",
         "Avançou", "Voltou de etapa", "Andou na etapa", "Travado"],
        "Sem movimento")
    out = m[["Pedido de Venda", *dims]].copy()
    out["Status anterior"] = m["Status Cockpit_ant"]
    out["Status atual"] = m["Status Cockpit"]
    out["Mudança"] = mud
    return out.reset_index(drop=True)


# ----------------------------------------------------------------------------- agregações
def _d(s: pd.Series) -> pd.Series:
    return s.dt.strftime("%Y-%m-%d")


def _iso(t):
    return None if pd.isna(t) else pd.Timestamp(t).strftime("%Y-%m-%dT%H:%M:%S")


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


def _leadtime_por_pedido(b: pd.DataFrame, regras: dict, dia_ref: pd.Timestamp) -> dict:
    """Tempo (horas) de cada passo do processo, pedido a pedido, para recalcular o lead time no painel
    ao filtrar por Status WMS, canal ou centro (mediana e p90 não se somam entre grupos).

    Escopo: pedidos em aberto (etapas 1–5) e expedidos nos últimos `dias_leadtime` dias, o mesmo
    universo da tabela de lead time. Formato compacto: dimensões em dicionário e uma linha por pedido
    [canal, centro, depósito, status WMS, min do passo 1 … min do total], com null quando o passo não ocorreu."""
    n_lt = int(regras.get("dias_leadtime", 7))
    em_aberto = b["Status Cockpit"].isin(regras["status_no_acompanhamento"])
    recentes = b["Expedido em"].notna() & (b["Expedido em"] >= dia_ref - pd.Timedelta(days=n_lt - 1))
    x = b[em_aberto | recentes]
    # minutos inteiros (precisão de 1 min, menor que horas com casas decimais); negativos viram vazio
    minutos = pd.DataFrame({nome: (x[c] - x[a]).dt.total_seconds() / 60 for nome, a, c in ETAPAS})
    minutos = minutos.where(minutos >= 0).round()
    manter = minutos.notna().any(axis=1)
    x, minutos = x[manter], minutos[manter]
    dims = {}
    codigos = {}
    for col in ("Canal", "Centro", "Depósito", "Status WMS"):
        cat = x[col].fillna("(vazio)").astype(str)
        dims[col] = sorted(cat.unique())
        codigos[col] = cat.map({v: i for i, v in enumerate(dims[col])})
    etapa_wms = x.assign(_w=x["Status WMS"].fillna("(vazio)").astype(str)).groupby("_w")["Status Cockpit"].agg(
        lambda s: str(s.mode().iloc[0]))
    linhas = pd.concat([pd.DataFrame(codigos, index=x.index), minutos], axis=1)
    linhas = linhas.astype(object).where(linhas.notna(), None)
    linhas = [[None if v is None else int(v) for v in r] for r in linhas.values.tolist()]
    return {
        "etapas": [n for n, _, _ in ETAPAS],
        "dims": {**dims, "etapa_status_wms": [etapa_wms[w] for w in dims["Status WMS"]]},
        "unidade": "min",
        "rows": linhas,
        "janela_dias": n_lt,
    }


def recalcular_leadtime(lt: dict, status_wms=None, canais=None, centros=None, depositos=None) -> list[dict]:
    """Recalcula mediana/p90/n de cada passo para o recorte pedido (listas; None = sem filtro).
    Mesma conta que o painel faz no navegador sobre `leadtime_status`."""
    d = lt["dims"]
    def idx(col, vals):
        return None if vals is None else {i for i, v in enumerate(d[col]) if v in set(vals)}
    sel = [(0, idx("Canal", canais)), (1, idx("Centro", centros)), (2, idx("Depósito", depositos)), (3, idx("Status WMS", status_wms))]
    rows = [r for r in lt["rows"] if all(s is None or r[i] in s for i, s in sel)]
    out = []
    for k, nome in enumerate(lt["etapas"]):
        st = _stats_horas(pd.Series([r[4 + k] for r in rows], dtype="float64") / 60)   # linhas em minutos
        out.append({"etapa": nome, **st})
    return out


def _quantis(vals: np.ndarray, pesos: np.ndarray | None = None) -> dict:
    """n, mediana e p90 (interpolação linear, como o pandas e o painel) de valores com repetição opcional."""
    v = np.repeat(np.asarray(vals, dtype="float64"), np.asarray(pesos, dtype="int64")) if pesos is not None else np.asarray(vals, dtype="float64")
    v = v[~np.isnan(v)]
    if not v.size:
        return {"n": 0, "mediana": None, "p90": None}
    return {"n": int(v.size), "mediana": round(float(np.quantile(v, 0.5)), 2), "p90": round(float(np.quantile(v, 0.9)), 2)}


# ----------------------------------------------------------------------------- prazo de coleta por transportadora
RESOLUCAO_COLETA_MIN = 5


def _coleta_por_transportadora(b: pd.DataFrame, ref, regras: dict) -> dict:
    """Prazo de coleta (Faturado em → Expedido em) por transportadora. O PROPRIO não está na base tratada (vai para
    a aba Transferências), então fica de fora aqui.

    - expedidos: pedidos da base com faturamento e expedição; tempo em minutos (negativo = inconsistente, fora);
    - aguardando: faturados sem expedição (cancelados fora); idade da espera até a data de extração.
    Formato compacto para o painel recalcular mediana/p90 com os filtros de canal/centro/depósito: dimensões em
    dicionário e linhas [canal, centro, depósito, transportadora, minutos, pedidos], com os minutos arredondados a
    RESOLUCAO_COLETA_MIN e linhas iguais somadas. Nada identifica o pedido."""
    alvo = float(regras.get("coleta_alvo_horas", 24))
    ref = pd.Timestamp(ref)
    x = b.assign(Transportadora=b["Transportadora"].fillna(SEM_TRANSPORTADORA))
    fat = x["Faturado em"].notna()
    cancel = x["Status Cockpit"].astype(str).str.startswith("7.")
    min_exp = (x["Expedido em"] - x["Faturado em"]).dt.total_seconds() / 60
    com_exp = fat & x["Expedido em"].notna()
    inconsist = com_exp & (min_exp < 0)
    m_exp = com_exp & (min_exp >= 0)
    m_ag = fat & x["Expedido em"].isna() & ~cancel
    min_ag = ((ref - x["Faturado em"]).dt.total_seconds() / 60).clip(lower=0)
    cols = ["Canal", "Centro", "Depósito", "Transportadora"]
    sel = x[m_exp | m_ag]
    dims = {}
    cod = pd.DataFrame(index=sel.index)
    for col in cols:
        cat = sel[col].fillna("(vazio)").astype(str)
        dims[col] = sorted(cat.unique())
        cod[col] = cat.map({v: i for i, v in enumerate(dims[col])}).astype(int)

    def compacta(mask, minutos):
        mk = mask.loc[sel.index]
        y = cod[mk].copy()
        if y.empty:
            return []
        r = RESOLUCAO_COLETA_MIN
        y["min"] = ((minutos.loc[sel.index][mk] / r).round() * r).astype(int)
        g = y.groupby(list(y.columns)).size()
        return [[int(v) for v in k] + [int(n)] for k, n in g.items()]

    return {
        "alvo_horas": alvo,
        "dims": dims,
        "cols": [*cols, "min", "pedidos"],
        "unidade": "min",
        "resolucao_min": RESOLUCAO_COLETA_MIN,
        "expedidos": compacta(m_exp, min_exp),
        "aguardando": compacta(m_ag, min_ag),
        "inconsistentes": int(inconsist.sum()),
        "janela": {"inicio": _iso(x.loc[m_exp, "Faturado em"].min()), "fim": _iso(x.loc[m_exp, "Expedido em"].max())},
    }


def resumir_coleta(coleta: dict, canais=None, centros=None, depositos=None) -> list[dict]:
    """Uma linha por transportadora para o recorte pedido (listas; None = sem filtro), da pior para a melhor:
    mais pedidos aguardando acima do alvo, depois maior p90 de coleta. Mesma conta que o painel faz no navegador."""
    d = coleta["dims"]

    def idx(col, vals):
        return None if vals is None else {i for i, v in enumerate(d[col]) if v in set(vals)}
    sel = [(0, idx("Canal", canais)), (1, idx("Centro", centros)), (2, idx("Depósito", depositos))]
    ok = lambda r: all(s is None or r[i] in s for i, s in sel)
    alvo_min = coleta["alvo_horas"] * 60
    por: dict = {}
    for tipo in ("expedidos", "aguardando"):
        for r in coleta[tipo]:
            if ok(r):
                por.setdefault(d["Transportadora"][r[3]], {"expedidos": [], "aguardando": []})[tipo].append((r[4], r[5]))
    out = []
    for nome, g in por.items():
        e, a = g["expedidos"], g["aguardando"]
        se = _quantis([m / 60 for m, _ in e], [n for _, n in e]) if e else _quantis([])
        sa = _quantis([m / 60 for m, _ in a], [n for _, n in a]) if a else _quantis([])
        out.append({"transportadora": nome, "expedidos": se["n"], "mediana_h": se["mediana"], "p90_h": se["p90"],
                    "aguardando": sa["n"], "idade_mediana_h": sa["mediana"],
                    "idade_max_h": round(max(m for m, _ in a) / 60, 2) if a else None,
                    "acima_alvo": int(sum(n for m, n in a if m > alvo_min))})
    out.sort(key=lambda o: (-o["acima_alvo"], -(o["p90_h"] if o["p90_h"] is not None else -1), -o["aguardando"], o["transportadora"]))
    return out


# ----------------------------------------------------------------------------- entrada × separação por hora
DIAS_SEMANA = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"]


def _entrada_separacao(b: pd.DataFrame, dia_ref, regras: dict) -> dict:
    """Pedidos que entraram (Cadastrada em: o 'Emitido em' do E-commerce não tem hora) e separações concluídas
    (Separado em) por dia da semana × hora, nas últimas `heatmap_semanas` semanas completas antes do dia da extração
    (o dia da extração, parcial, fica de fora; a janela não começa antes do 1º dia completo da base).
    `dias_por_semana` diz quantas vezes cada dia da semana aparece na janela: o painel divide para ter a média."""
    semanas = int(regras.get("heatmap_semanas", 4))
    fim = pd.Timestamp(dia_ref).normalize()
    ini = fim - pd.Timedelta(days=7 * semanas)
    cad = b["Cadastrada em"]
    if cad.notna().any():
        p = cad.min()
        ini = max(ini, p.normalize() + (pd.Timedelta(days=1) if p > p.normalize() else pd.Timedelta(0)))
    dias = pd.date_range(ini, fim - pd.Timedelta(days=1), freq="D")
    n_dias = [int((dias.day_of_week == i).sum()) for i in range(7)]
    dims = ["Canal", "Centro", "Depósito"]
    partes = []
    for nome, col in (("entrada", "Cadastrada em"), ("separacao", "Separado em")):
        t = b[col]
        m = t.notna() & (t >= ini) & (t < fim)
        x = b.loc[m, dims].assign(dia_semana=t[m].dt.day_of_week.astype(int), hora=t[m].dt.hour.astype(int))
        partes.append(x.groupby([*dims, "dia_semana", "hora"], dropna=False).size().rename(nome))
    cubo = pd.concat(partes, axis=1).fillna(0).astype(int).reset_index() if any(len(p) for p in partes) else \
        pd.DataFrame(columns=[*dims, "dia_semana", "hora", "entrada", "separacao"])
    return {
        "semanas": semanas,
        "inicio": ini.strftime("%Y-%m-%d") if len(dias) else None,
        "fim": (fim - pd.Timedelta(days=1)).strftime("%Y-%m-%d") if len(dias) else None,
        "dias_semana": DIAS_SEMANA,
        "dias_por_semana": n_dias,
        "coluna_entrada": "Cadastrada em",
        "coluna_separacao": "Separado em",
        "cubo": _registros(cubo),
    }


def media_entrada_separacao(es: dict, canais=None) -> dict:
    """Média por dia da semana × hora de entrada, separação e saldo (entrada − separação) para os canais pedidos.
    Devolve {'entrada': 7×24, 'separacao': 7×24, 'saldo': 7×24}. Mesma conta do painel."""
    out = {k: [[0.0] * 24 for _ in range(7)] for k in ("entrada", "separacao")}
    cols = es["cubo"]["cols"]
    for linha_ in es["cubo"]["rows"]:
        r = dict(zip(cols, linha_))
        if canais is not None and r["Canal"] not in canais:
            continue
        for k in out:
            out[k][int(r["dia_semana"])][int(r["hora"])] += float(r[k])
    for k in out:
        out[k] = [[(v / es["dias_por_semana"][d]) if es["dias_por_semana"][d] else 0.0 for v in linha]
                  for d, linha in enumerate(out[k])]
    out["saldo"] = [[e - s for e, s in zip(le, ls)] for le, ls in zip(out["entrada"], out["separacao"])]
    return out


def construir_dashboard(base: pd.DataFrame, qualidade: dict, data_ext: datetime,
                        regras: dict, nome_arquivo: str = "", anterior: pd.DataFrame | None = None,
                        ext_anterior: datetime | None = None,
                        transferencias: pd.DataFrame | None = None) -> dict:
    dims = ["Canal", "Centro", "Depósito"]
    abertos_status = regras["status_no_acompanhamento"]
    ref = pd.Timestamp(data_ext)
    dia_ref = ref.normalize()

    b = classificar_prazo(base, regras, ref)
    b["_dia"] = _d(b[COL_REF])

    # 1) Acompanhamento Geral (cubo para a dinâmica) -------------------------
    ab = b[b["Status Cockpit"].isin(abertos_status)]
    acomp = (ab.groupby(dims + ["_dia", "Status Cockpit"], dropna=False)
               .size().rename("pedidos").reset_index()
               .rename(columns={"_dia": "data", "Status Cockpit": "status"}))

    # 1b) Mesma dinâmica, aberta pelos status do WMS (passo a passo) ---------
    acomp_wms = (ab.groupby(dims + ["_dia", "Status Cockpit", "Status WMS"], dropna=False)
                   .size().rename("pedidos").reset_index()
                   .rename(columns={"_dia": "data", "Status Cockpit": "status", "Status WMS": "status_wms"}))

    # 1b2) Etapa × canal × centro × depósito × situação do prazo (filtros próprios de "Pedidos em aberto por etapa").
    #      Agregado independente da lista de pedidos, que pode não ser publicada (privacidade).
    etapa_prazo = (ab.assign(_sit=ab["Situação prazo"].fillna("Sem situação"))
                     .groupby(dims + ["Status Cockpit", "_sit"], dropna=False)
                     .size().rename("pedidos").reset_index()
                     .rename(columns={"Status Cockpit": "status", "_sit": "situacao"}))

    # 1c) Transportadora × canal/centro/depósito (para conferir a atuação) ----
    tm = b.assign(_ab=b["Status Cockpit"].isin(abertos_status),
                  _ag=b["Status Cockpit"].astype(str).str.startswith("5."))
    transp_mix = (tm.groupby(dims + ["Transportadora"], dropna=False)
                    .agg(pedidos=("Pedido de Venda", "size"), abertos=("_ab", "sum"), aguardando=("_ag", "sum"))
                    .reset_index())

    # 1d) Tempo histórico de cada etapa até o faturamento (base da previsão de estouro)
    #     etapa 1 conta da data de referência, 2 da onda, 3 da separação, 4 da conferência.
    fat_rec = b[b["Faturado em"].notna() & (b["Faturado em"] >= dia_ref - pd.Timedelta(days=int(regras.get("dias_sla", 14)) - 1))]
    partes = []
    for etapa, col in (("1", COL_REF), ("2", "Onda Gerada em"), ("3", "Separado em"), ("4", "Conferido em")):
        x = fat_rec[fat_rec[col].notna()]
        h = (x["Faturado em"] - x[col]).dt.total_seconds() / 3600
        g = h[h >= 0].groupby(x.loc[h >= 0, "Canal"])
        partes.append(pd.DataFrame({"n": g.size(), "p50": g.median(), "p75": g.quantile(0.75)})
                      .reset_index().assign(etapa=etapa))
    ate_faturar = pd.concat(partes, ignore_index=True)[["Canal", "etapa", "n", "p50", "p75"]].round(2) if partes else pd.DataFrame()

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

    # 6b) Prazo: faturados por dia de faturamento (para o % no prazo) ---------
    # Dias logo após o início da exportação ficam de fora: os faturados neles que foram cadastrados
    # antes da janela (justamente os atrasados) não estão na base e inflariam o % no prazo.
    ini_sla = dia_ref - pd.Timedelta(days=int(regras.get("dias_sla", 14)) - 1)
    sla_cortado = False
    if b[COL_REF].notna().any():
        cobertura = b[COL_REF].min().normalize() + pd.Timedelta(days=int(regras.get("sla_dias_cobertura", 7)))
        sla_cortado = cobertura > ini_sla
        ini_sla = max(ini_sla, cobertura)
    f = b[b["Situação prazo"].isin(["Faturado no prazo", "Faturado fora do prazo"]) & (b["Faturado em"] >= ini_sla)]
    sla = (f.assign(data=_d(f["Faturado em"]), ok=(f["Situação prazo"] == "Faturado no prazo").astype(int))
             .groupby(dims + ["data"], dropna=False)
             .agg(faturados=("ok", "size"), no_prazo=("ok", "sum")).reset_index())
    qualidade["sem_data_faturamento"] = int((b["Situação prazo"] == "Sem data de faturamento").sum())

    # 6c) Comparativo com a base anterior ------------------------------------
    comparativo, mud = None, None
    if anterior is not None and ext_anterior is not None and pd.Timestamp(ext_anterior) < ref:
        try:
            mud = comparar_bases(b, anterior, regras)
        except Exception as e:  # base anterior incompatível: segue sem comparativo
            qualidade["comparativo_erro"] = f"{type(e).__name__}: {e}"
            mud = None
    if mud is not None:
        resumo = mud.groupby(dims + ["Mudança"], dropna=False).size().rename("pedidos").reset_index()
        mm = mud.assign(**{"Status anterior": mud["Status anterior"].fillna(NOVO_NA_BASE),
                           "Status atual": mud["Status atual"].fillna(FORA_DA_BASE)})
        matriz = (mm.groupby(dims + ["Status anterior", "Status atual"], dropna=False).size()
                  .rename("pedidos").reset_index().rename(columns={"Status atual": "status"}))
        comparativo = {
            "base_anterior": pd.Timestamp(ext_anterior).strftime("%Y-%m-%dT%H:%M:%S"),
            "horas": round((ref - pd.Timestamp(ext_anterior)).total_seconds() / 3600, 1),
            "resumo": _registros(resumo),
            "matriz": _registros(matriz),
        }

    # 7) Pedidos em aberto (detalhe para aging e drill-down) ------------------
    priv = regras.get("privacidade", {})
    pedidos = None
    if priv.get("publicar_lista_pedidos_abertos", True):
        cols = ["Canal", "Centro", "Depósito", "Pedido de Venda", "Nota Fiscal", "Status WMS",
                "Status Cockpit", "Transportadora", "Onda", "Carga", "Qtde Uni", "Qtde SKU",
                "Qtde Volume", COL_REF, "Cadastrada em", "Emitido em", "Onda Gerada em", "Separado em",
                "Conferido em", "Faturado em", "Prazo (h)", "Limite prazo", "Situação prazo"]
        if not priv.get("remover_destinatario_na_publicacao", True):
            cols.insert(6, "Destinatário")
        ab_det = b[b["Status Cockpit"].isin(abertos_status)]
        if mud is not None:
            ab_det = ab_det.merge(mud[["Pedido de Venda", "Status anterior", "Mudança"]],
                                  on="Pedido de Venda", how="left")
            cols += ["Status anterior", "Mudança"]
        pedidos = _registros(ab_det[cols].sort_values(COL_REF))

    # 7b) Transferências (O PROPRIO), com destinatário --------------------------
    transf_pub = None
    if transferencias is not None and priv.get("publicar_transferencias", True):
        t = transferencias.copy()
        t["Status Cockpit"] = t["Status Cockpit"].astype(str)
        internos = {normalizar_texto(d) for d in regras.get("destinatarios_internos", [])}
        marcador = normalizar_texto(priv.get("marcador_cliente", MARCADOR_CLIENTE))
        nome_d = t["Destinatário"].map(lambda d: normalizar_texto(_limpar_nome(d)))
        vazio = nome_d == ""
        # sem lista de internos ninguém é interno (a anonimização também esvazia todos); o marcador da base
        # crua anonimizada é sempre cliente de fora: reprocessar a crua anonimizada = processar a original
        interno = nome_d.isin(internos) & (nome_d != marcador)
        # Destinatário vazio: base antiga gravada sem nenhum nome (todas as linhas vazias) não diz nada, fica como
        # transferência; se há nomes na base, vazio = cliente de fora
        if len(t) and vazio.all():
            interno = interno | vazio
        # O PROPRIO para um destinatário de fora = cliente retirando com veículo próprio: nome não é publicado
        t["Tipo"] = np.where(interno, "Transferência", "Retirada pelo cliente")
        t["Destinatário"] = t["Destinatário"].where(interno & ~vazio)
        transf_pub = _registros(t[["Tipo", "Centro", "Depósito", "Tipo Pedido", "Pedido de Venda", "Nota Fiscal",
                                   "Destinatário", "Status WMS", "Status Cockpit", "Transportadora", "Onda",
                                   "Carga", *COLS_QTD, *COLS_DATA]].sort_values("Cadastrada em"))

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
            "sla_inicio": ini_sla.strftime("%Y-%m-%d"),
            "sla_cortado_pela_janela": bool(sla_cortado),
            "processado_em": datetime.now(TZ_BR).strftime("%Y-%m-%dT%H:%M:%S"),
            "periodo_base": {
                "inicio": _iso(b[COL_REF].min()),
                "fim": _iso(b[COL_REF].max()),
                "inicio_por_canal": {str(k): _iso(v) for k, v in b.groupby("Canal")[COL_REF].min().items() if pd.notna(v)},
            },
        },
        "qualidade": qualidade,
        "regras": {k: regras[k] for k in ("centros_por_canal", "canais", "ordem_canais", "status_cockpit",
                                         "status_no_acompanhamento", "transportadoras_excluidas",
                                         "faixas_aging_horas", "flag_atualizacao_horas",
                                         "dias_leadtime", "prazos_faturamento_horas", "prazo_risco_pct",
                                         "dias_sla", "data_referencia_por_canal", "data_referencia_padrao",
                                         "sla_dias_cobertura", "depositos_tipo") if k in regras}
                  | {"colunas_publicadas_base": (regras.get("colunas_publicaveis") or {}).get("base"),
                     "marcador_cliente": (regras.get("privacidade") or {}).get("marcador_cliente"),
                     "destinatarios_internos": regras.get("destinatarios_internos")},
        "kpis": kpis,
        "acompanhamento": _registros(acomp),
        "status": _registros(status),
        "series": _registros(series),
        "hora": _registros(hora),
        "leadtime": lead,
        "leadtime_status": _leadtime_por_pedido(b, regras, dia_ref),
        "etapa_prazo": _registros(etapa_prazo),
        "transportadoras": _registros(transp),
        "sla": _registros(sla),
        "comparativo": comparativo,
        "acompanhamento_wms": _registros(acomp_wms),
        "transp_mix": _registros(transp_mix),
        "ate_faturar": _registros(ate_faturar),
        "transferencias": transf_pub,
        "coleta": _coleta_por_transportadora(b, ref, regras),
        "entrada_separacao": _entrada_separacao(b, dia_ref, regras),
        "pedidos_abertos": pedidos,
    }


def base_para_publicar(base: pd.DataFrame, regras: dict) -> pd.DataFrame:
    if regras.get("privacidade", {}).get("remover_destinatario_na_publicacao", True):
        return base.drop(columns=["Destinatário"])
    return base


def processar(conteudo: bytes, nome_arquivo: str, regras: dict,
              anterior: pd.DataFrame | None = None, ext_anterior: datetime | None = None):
    """Ponto de entrada único: bytes -> (base_tratada, dashboard_dict).

    `anterior` (de ler_tratada) e `ext_anterior` habilitam o comparativo; só é feito se a
    base anterior for mais antiga que esta."""
    bruto = ler_base(conteudo, nome_arquivo)
    base, qualidade, data_ext, transf = tratar(bruto, regras, nome_arquivo)
    dash = construir_dashboard(base, qualidade, data_ext, regras, nome_arquivo, anterior, ext_anterior, transf)
    return base, dash


# ----------------------------------------------------------------------------- cubagem (Acompanhamento Saída por Nota Fiscal)
# Segunda base do WMS, importada ~1x por dia. Traz a cubagem (m³) por nota fiscal e é cruzada com os
# pedidos em aberto da base principal (Acompanhamento Geral) para dizer às transportadoras quantos m³ coletar.
COL_M3 = "Cubagem (m³)"
COLUNAS_CUBAGEM = ["Pedido de Venda", "Nota Fiscal", "Transportadora", "Cubagem m³", "Status NF"]
SEM_TRANSPORTADORA = "(sem transportadora)"


def parse_decimal_br(s: pd.Series) -> pd.Series:
    """Texto numérico -> float. Regra única e determinística (fonte: WMS/SAP brasileiros e células .xlsx lidas como texto):
      - com vírgula e ponto: o ÚLTIMO dos dois é o decimal ('1.234,567' e '1,234.567' -> 1234.567);
      - só vírgula: uma vírgula é o decimal ('0,045', '1,234' -> 1.234); várias são milhar ('1,234,567' -> 1234567);
      - só ponto: um ponto é o decimal ('12.5', '1.234' -> 1.234, como o .xlsx grava 1,234); vários são milhar
        ('1.234.567' -> 1234567);
      - vazio ou ilegível -> NaN."""
    t = s.astype("string").str.strip().str.replace(r"\s", "", regex=True)

    def um(v):
        if v is None or v is pd.NA or v == "":
            return np.nan
        c, p = v.count(","), v.count(".")
        if c and p:
            dec = "," if v.rfind(",") > v.rfind(".") else "."
            mil = "." if dec == "," else ","
            v = v.replace(mil, "").replace(dec, ".")
        elif c:
            v = v.replace(",", ".") if c == 1 else v.replace(",", "")
        elif p > 1:
            v = v.replace(".", "")
        try:
            return float(v)
        except ValueError:
            return np.nan
    return pd.Series([um(v) for v in t], index=s.index, dtype="float64")


def _chave_doc(s: pd.Series) -> pd.Series:
    """Pedido/NF como chave de cruzamento: sem espaços, sem o '.0' do Excel e sem zeros à esquerda
    (a base principal traz '0081485974' onde a cubagem traz '81485974')."""
    t = s.astype("string").str.strip().str.replace(r"\.0+$", "", regex=True).str.lstrip("0")
    return t.where(t.notna() & (t != ""), pd.NA)


def ler_cubagem(conteudo: bytes, nome_arquivo: str = "") -> pd.DataFrame:
    df = _ler_tabela(conteudo, nome_arquivo)
    col = next((c for c in df.columns if normalizar_texto(c) == "CUBAGEM M3"), None)
    faltando = ([] if col else [COL_M3]) + [c for c in ("Nota Fiscal", "Transportadora") if c not in df.columns]
    if faltando:
        raise ValueError("Arquivo não parece ser a exportação 'Acompanhamento Saída por Nota Fiscal'. "
                         "Colunas ausentes: " + ", ".join(faltando))
    return df.rename(columns={col: COL_M3}) if col != COL_M3 else df


def tratar_cubagem(df_bruto: pd.DataFrame, regras: dict, nome_arquivo: str = ""):
    """Base da cubagem -> (tratada, qualidade, data_extracao).

    Tratada: Pedido de Venda, Nota Fiscal, Transportadora (nome limpo: sem espaços extras e sem ponto final,
    'CAXIAS ... LTDA.' = 'CAXIAS ... LTDA'), Cubagem m³ (decimal com vírgula convertido) e Status NF.
    Não leva nenhuma coluna de cliente."""
    cfg = regras.get("cubagem", {})
    rot = cfg.get("rotulo_sem_transportadora", SEM_TRANSPORTADORA)
    df = df_bruto.copy()
    txt = lambda c: df[c].astype("string").str.strip() if c in df.columns else pd.Series(pd.NA, index=df.index, dtype="string")
    bruto_m3 = df[COL_M3].astype("string").str.strip()
    m3 = parse_decimal_br(bruto_m3)
    vazio = bruto_m3.isna() | (bruto_m3 == "")
    out = pd.DataFrame({
        "Pedido de Venda": txt("Pedido de Venda"),
        "Nota Fiscal": txt("Nota Fiscal"),
        "Transportadora": df["Transportadora"].map(_limpar_nome).replace("", rot),
        "Cubagem m³": m3.fillna(0.0).round(6),
        "Status NF": txt("Status da Nota Fiscal").str.upper(),
    })
    q = {
        "linhas_lidas": int(len(df)),
        "cubagem_zero": int((m3 == 0).sum()),
        "cubagem_vazia": int(vazio.sum()),
        "cubagem_ilegivel": int((m3.isna() & ~vazio).sum()),
        "sem_pedido_e_sem_nf": int((_chave_doc(out["Pedido de Venda"]).isna() & _chave_doc(out["Nota Fiscal"]).isna()).sum()),
        "nf_repetidas": int(_chave_doc(out["Nota Fiscal"]).dropna().duplicated().sum()),
        "m3_total": round(float(out["Cubagem m³"].sum()), 6),
    }
    data_ext = extrair_data_exportacao(nome_arquivo)
    q["data_extracao_origem"] = "nome do arquivo" if data_ext else "horário do processamento"
    if data_ext is None:
        data_ext = datetime.now(TZ_BR).replace(tzinfo=None)
    return out, q, data_ext


def ler_tratada_cubagem(conteudo: bytes) -> pd.DataFrame:
    if conteudo[:2] == b"\x1f\x8b":
        conteudo = gzip.decompress(conteudo)
    df = pd.read_csv(io.BytesIO(conteudo), sep=";", dtype=str, encoding="utf-8-sig")
    df["Cubagem m³"] = pd.to_numeric(df["Cubagem m³"], errors="coerce").fillna(0.0)
    return df[COLUNAS_CUBAGEM]


def _df_registros(t) -> pd.DataFrame | None:
    return pd.DataFrame(t["rows"], columns=t["cols"]) if t and t.get("cols") else None


def _casar(u: pd.DataFrame, cub: pd.DataFrame):
    """Cubagem de cada pedido de `u`: primeiro pelo Pedido de Venda e, se não achar, pela Nota Fiscal.
    Cada linha da cubagem serve a um só pedido (chaves repetidas entre pedidos: só o primeiro recebe).
    Devolve (m3, achou, via, transportadora_na_cubagem, linhas_da_cubagem_usadas)."""
    kp, kn = _chave_doc(u["Pedido de Venda"]), _chave_doc(u["Nota Fiscal"])
    g_p = cub.dropna(subset=["_ped"]).groupby("_ped")
    m3 = kp.map(g_p["Cubagem m³"].sum()).astype("float64")
    t_cub = kp.map(g_p["Transportadora"].first()).astype("object")
    m3[kp.notna() & kp.duplicated(keep="first")] = np.nan
    achou_p = m3.notna()
    usada = cub["_ped"].isin(set(kp[achou_p].dropna()))

    livre = cub[~usada].dropna(subset=["_nf"])
    g_n = livre.groupby("_nf")
    cand = kn[~achou_p & kn.notna()]
    cand = cand[~cand.duplicated(keep="first")]
    m3_n = cand.map(g_n["Cubagem m³"].sum()).astype("float64")
    achou_n = m3_n.notna()
    m3.loc[m3_n.index[achou_n]] = m3_n[achou_n]
    t_cub.loc[cand.index[achou_n]] = cand[achou_n].map(g_n["Transportadora"].first())
    usada = usada | (cub["_nf"].isin(set(cand[achou_n])) & ~usada)
    via = pd.Series("", index=u.index)
    via[achou_p] = "pedido"
    via[m3_n.index[achou_n]] = "nf"
    return m3.fillna(0.0), m3.notna(), via, t_cub, usada


def _agrega_m3(g):
    return g.agg(pedidos=("_um", "size"), com_cubagem=("_achou", "sum"), m3=("_m3", "sum"))


def montar_cubagem(cub: pd.DataFrame, qualidade: dict, data_ext, regras: dict, nome_arquivo: str = "",
                   dash: dict | None = None) -> dict:
    """Monta o cubagem.json: visão bruta (soma do arquivo por transportadora, igual à tabela manual) e,
    havendo a base principal (`dash`, o dashboard.json do Acompanhamento Geral), o cruzamento com os
    pedidos em aberto (as transferências O PROPRIO ficam de fora)."""
    cfg = regras.get("cubagem", {})
    rot = cfg.get("rotulo_sem_transportadora", SEM_TRANSPORTADORA)
    r6 = lambda x: round(float(x), 6)
    cub = cub[COLUNAS_CUBAGEM].reset_index(drop=True).copy()
    cub["_ped"], cub["_nf"] = _chave_doc(cub["Pedido de Venda"]), _chave_doc(cub["Nota Fiscal"])
    excl = {normalizar_texto(t) for t in regras.get("transportadoras_excluidas", [])}
    cub["_excl"] = cub["Transportadora"].map(normalizar_texto).isin(excl)

    # visão bruta: soma direta da coluna, uma linha por transportadora
    base_bruta = cub if cfg.get("bruto_inclui_transportadoras_excluidas", True) else cub[~cub["_excl"]]
    bruto = (base_bruta.groupby("Transportadora").agg(linhas=("Nota Fiscal", "size"), m3=("Cubagem m³", "sum"))
             .reset_index().sort_values(["m3", "Transportadora"], ascending=[False, True]))
    bruto["m3"] = bruto["m3"].round(6)

    cruzado = cobertura = None
    principal = None
    pedidos_abertos = dash.get("pedidos_abertos") if dash else None
    if dash and pedidos_abertos:
        abertos_status = regras["status_no_acompanhamento"]
        principal = {"data_extracao": dash["meta"]["data_extracao"], "arquivo": dash["meta"].get("arquivo")}
        p = _df_registros(pedidos_abertos)
        p = p[p["Status Cockpit"].isin(abertos_status)
              & ~p["Transportadora"].map(normalizar_texto).isin(excl)].copy()
        p["_g"] = "P"
        cols_u = ["_g", "Pedido de Venda", "Nota Fiscal", "Transportadora", "Canal", "Centro", "Depósito", "Status Cockpit"]
        u = p.reindex(columns=cols_u).reset_index(drop=True)
        u["Transportadora"] = u["Transportadora"].map(_limpar_nome).replace("", rot)
        m3, achou, via, t_cub, usada = _casar(u, cub)
        u["_m3"], u["_achou"], u["_um"] = m3, achou.astype(int), 1
        eh_p = u["_g"] == "P"
        up = u[eh_p]

        dims = ["Transportadora", "Canal", "Centro", "Depósito", "Status Cockpit"]
        cruz = _agrega_m3(up.groupby(dims, dropna=False)).reset_index().sort_values("m3", ascending=False)
        cruz["m3"] = cruz["m3"].round(6)
        cruzado = _registros(cruz)

        sem = cub[~usada & ~cub["_excl"]]  # O PROPRIO (transferências) fica fora desta conta
        sem_status = sem["Status NF"].fillna("(sem status)").value_counts()
        diverge = achou & t_cub.notna() & (t_cub.map(_limpar_nome) != u["Transportadora"])
        n_ab, n_ok = int(len(up)), int(up["_achou"].sum())
        cobertura = {
            "pedidos_abertos": n_ab, "com_cubagem": n_ok, "sem_cubagem": n_ab - n_ok,
            "pct": round(n_ok / n_ab, 4) if n_ab else None,
            "via_nota_fiscal": int(((via == "nf") & eh_p).sum()),
            "transportadora_divergente": int((diverge & eh_p).sum()),
            "cubagem_sem_pedido": {
                "linhas": int(len(sem)), "m3": r6(sem["Cubagem m³"].sum()),
                "por_status": {str(k): int(v) for k, v in sem_status.items()},
            },
        }

    ext = pd.Timestamp(data_ext)
    return {
        "meta": {
            "versao_pipeline": VERSAO_PIPELINE,
            "versao_regras": regras.get("versao_regras"),
            "arquivo": nome_arquivo,
            "data_extracao": ext.strftime("%Y-%m-%dT%H:%M:%S"),
            "processado_em": datetime.now(TZ_BR).strftime("%Y-%m-%dT%H:%M:%S"),
            "casas_decimais": int(cfg.get("casas_decimais", 3)),
            "cobertura_minima_pct": cfg.get("cobertura_minima_pct", 0.9),
            "aviso_defasagem_horas": cfg.get("aviso_defasagem_horas", 24),
            "principal": principal,
        },
        "qualidade": qualidade,
        "bruto": _registros(bruto),
        "bruto_total": {"linhas": int(len(cub)), "m3": r6(cub["Cubagem m³"].sum())},
        "cruzado": cruzado,
        "cobertura": cobertura,
        "linhas": _registros(cub[COLUNAS_CUBAGEM]),
    }


def processar_cubagem(conteudo: bytes, nome_arquivo: str, regras: dict, dash: dict | None = None):
    """Ponto de entrada da cubagem: bytes -> (tratada, cubagem_dict). `dash` = dashboard da base principal."""
    bruto = ler_cubagem(conteudo, nome_arquivo)
    cub, q, data_ext = tratar_cubagem(bruto, regras, nome_arquivo)
    return cub, montar_cubagem(cub, q, data_ext, regras, nome_arquivo, dash)


def recruzar_cubagem(cubagem: dict, dash: dict | None, regras: dict) -> dict:
    """Refaz o cruzamento de uma cubagem já tratada (o 'linhas' do cubagem.json) com outra base principal.
    Usado quando só a base principal muda."""
    cub = _df_registros(cubagem["linhas"])
    cub["Cubagem m³"] = pd.to_numeric(cub["Cubagem m³"], errors="coerce").fillna(0.0)
    m = cubagem["meta"]
    return montar_cubagem(cub, cubagem.get("qualidade", {}), datetime.fromisoformat(m["data_extracao"]),
                          regras, m.get("arquivo") or "", dash)


# ----------------------------------------------------------------------------- SAP (ZSD042 + VL06O)
# ZSD042: remessas liberadas para embarque / bloqueadas para faturamento (1 linha por item).
# VL06O : remessas de saída com o status da saída de mercadorias (SM) (1 linha por item).
# Cada base vira 1 linha por Remessa e é cruzada com o WMS (Remessa SAP = Pedido de Venda do WMS).
# Nada de cliente, preço, região ou usuário passa daqui: a anonimização guarda só a lista branca de colunas.
SAP_PADRAO = {
    "canais_distribuicao": {"24": "E-COMMERCE", "40": "LOJAS", "19": "GARANTIA"},
    "status": {"pendente": "0. Pendente de integração no WMS", "bloqueada": "Bloqueada no SAP",
               "fora_periodo": "Fora do período da base WMS", "no_wms": "Integrada no WMS",
               "sem_base_wms": "Sem base WMS para cruzar"},
    "texto_lista_bloqueada": "BLOQUEAD", "texto_lista_liberada": "LIBERAD",
    "status_sm": {"C": "Concluído", "A": "Aberto (não faturado)", "sem": "Sem VL06O"},
    "incoterm_fob": "FOB", "margem_cobertura_horas": 0,
    "idade_pendente_atencao_horas": 4, "idade_pendente_critica_horas": 24,
    "integracao_alvo_horas": 4,
}
COLS_ZSD = ["Remessa", "Criada em", "Tipo doc.vendas", "Transportadora", "Incoterm", "Escritório de vendas",
            "Centro SAP", "Depósito SAP", "Canal cód.", "Canal", "Lista", "Bloqueio", "Itens", "Qtd"]
COLS_VL = ["Remessa", "Centro SAP", "Depósito SAP", "Canal cód.", "Canal", "Status SM", "Data SM", "Itens", "Qtd"]


def _cfg_sap(regras: dict) -> dict:
    cfg = {**SAP_PADRAO, **(regras.get("sap") or {})}
    for k in ("status", "status_sm", "canais_distribuicao"):
        cfg[k] = {**SAP_PADRAO[k], **((regras.get("sap") or {}).get(k) or {})}
    return cfg


def _achar_col(df: pd.DataFrame, candidatos) -> str | None:
    mapa = {normalizar_texto(c): c for c in df.columns}
    for c in candidatos:
        if normalizar_texto(c) in mapa:
            return mapa[normalizar_texto(c)]
    return None


def _txt(df: pd.DataFrame, col) -> pd.Series:
    """Coluna como texto sem espaços; vazio vira None."""
    if col is None:
        return pd.Series([None] * len(df), index=df.index, dtype=object)
    return df[col].astype(object).map(lambda v: None if v is None or (isinstance(v, float) and np.isnan(v)) or pd.isna(v)
                                       else (str(v).strip() or None))


def _cod(v):
    """'24', '24.0' e '024' -> '24'."""
    if not isinstance(v, str) or not v.strip():
        return None
    s = re.sub(r"\.0+$", "", v.strip()).lstrip("0")
    return s or "0"


def _data_sap(s: pd.Series) -> pd.Series:
    """Data do SAP: ISO (2026-10-07 [00:00:00], como vem do .xlsx) ou dd/mm/aaaa e dd.mm.aaaa (CSV)."""
    def iso(v):
        return v.strip()[:10] if isinstance(v, str) and re.match(r"^\s*\d{4}-\d{2}-\d{2}", v) else None

    def br(v):
        return re.sub(r"[.-]", "/", v.strip())[:10] if isinstance(v, str) and re.match(r"^\s*\d{1,2}[./-]\d{1,2}[./-]\d{4}", v) else None
    a = pd.to_datetime(s.astype(object).map(iso), format="%Y-%m-%d", errors="coerce")
    b = pd.to_datetime(s.astype(object).map(br), format="%d/%m/%Y", errors="coerce")
    return a.fillna(b)


def _hora_sap(s: pd.Series) -> pd.Series:
    """'17:34:30', '17:34' ou '1900-01-01 17:34:30' -> timedelta (vazio -> 0)."""
    def seg(v):
        m = re.search(r"(\d{1,2}):(\d{2})(?::(\d{2}))?", v) if isinstance(v, str) else (
            re.search(r"(\d{1,2}):(\d{2})(?::(\d{2}))?", str(v)) if v is not None and not pd.isna(v) else None)
        return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3) or 0) if m else 0
    return pd.to_timedelta(s.astype(object).map(seg).astype("int64"), unit="s")


def _iso_s(s: pd.Series) -> pd.Series:
    return s.dt.strftime("%Y-%m-%dT%H:%M:%S")


def centro_sap_para_wms(centro: pd.Series, cfg: dict) -> pd.Series:
    """Centro do SAP no código do WMS ('centros_sap_wms', ex. SAP B125 = WMS B124); os demais ficam iguais."""
    eq = {str(k).upper(): str(v).upper() for k, v in (cfg.get("centros_sap_wms") or {}).items()}
    return centro.map(lambda c: eq.get(str(c).upper(), str(c).upper()) if isinstance(c, str) and c else None)


def _canal_sap(cod: pd.Series, cfg: dict, centro: pd.Series | None = None, regras: dict | None = None) -> pd.Series:
    """Canal pelo Canal distribuição. Códigos em 'canais_pelo_centro' (ex. 22, devoluções/rejeitados do depósito
    B137, que acontecem em qualquer centro) não definem canal: vale o canal do centro (mesma regra do WMS)."""
    mapa = {_cod(k): v for k, v in cfg["canais_distribuicao"].items()}
    canal = cod.map(lambda c: mapa.get(c) if isinstance(c, str) else None)
    pelo_centro = {_cod(k) for k in (cfg.get("canais_pelo_centro") or [])}
    if centro is not None and regras is not None and pelo_centro:
        cen, _ = mapas_canal(regras)
        m = cod.map(lambda c: isinstance(c, str) and c in pelo_centro)
        canal = canal.where(~m, centro_sap_para_wms(centro, cfg).map(lambda c: cen.get(c) if c else None))
    return canal


def _junta(s: pd.Series):
    v = list(dict.fromkeys(x for x in s if x is not None and not pd.isna(x)))
    return " / ".join(v) or None


def ler_sap(conteudo: bytes, nome_arquivo: str = ""):
    """Lê o .csv (;) ou o .xlsx original do SAP. Devolve (tipo, DataFrame cru em texto)."""
    df = _ler_tabela(conteudo, nome_arquivo)
    nomes = {normalizar_texto(c) for c in df.columns}
    if {"REMESSA", "TIPO DE LISTA", "CANAL DISTRIBUICAO"} <= nomes:
        return "sap_zsd042", df
    if {"REMESSA", "ST MOV MERCADORIAS"} <= nomes:
        return "sap_vl06o", df
    raise ValueError("Arquivo não parece ser a ZSD042 nem a VL06O do SAP. "
                     "A ZSD042 precisa das colunas Remessa, Tipo de Lista e Canal distribuição; "
                     "a VL06O, de Remessa e St.mov.mercadorias.")


def _data_ext_sap(nome_arquivo: str):
    data_ext = extrair_data_exportacao(nome_arquivo)
    origem = "nome do arquivo" if data_ext else "horário do processamento"
    return (data_ext or datetime.now(TZ_BR).replace(tzinfo=None)), origem


def tratar_zsd042(df_bruto: pd.DataFrame, regras: dict, nome_arquivo: str = ""):
    """ZSD042 (1 linha por item) -> (1 linha por Remessa, qualidade, data_extracao).
    Lista = Bloqueada se algum item está na lista de bloqueadas; senão Liberada. O canal vem do Canal distribuição."""
    cfg = _cfg_sap(regras)
    df = df_bruto.copy()
    c = lambda *n: _achar_col(df, n)
    rem = _txt(df, c("Remessa")).map(lambda v: _cod(re.sub(r"\.0+$", "", v)) if isinstance(v, str) and v else None)
    lista_n = _txt(df, c("Tipo de Lista")).map(lambda v: normalizar_texto(v) if isinstance(v, str) and v else "")
    cria = _data_sap(df[c("Data de criação", "Criado em")]) if c("Data de criação", "Criado em") else pd.Series(pd.NaT, index=df.index)
    if c("Data de criação") and c("Hora da criação"):
        cria = cria + _hora_sap(df[c("Hora da criação")])
    cod = _txt(df, c("Canal distribuição")).map(_cod)
    qtd = parse_decimal_br(df[c("Qtd.remessa")]) if c("Qtd.remessa") else pd.Series(np.nan, index=df.index)
    it = pd.DataFrame({
        "Remessa": rem, "Criada em": cria, "Tipo doc.vendas": _txt(df, c("Tipo doc.vendas")),
        "Transportadora": _txt(df, c("Nome.1", "Transportadora")).map(lambda v: _limpar_nome(v) or None if isinstance(v, str) and v else None),
        "Incoterm": _txt(df, c("Incoterms", "Incoterm")).map(lambda v: v.upper() if isinstance(v, str) and v else None),
        "Escritório de vendas": _txt(df, c("Escritório de vendas")),
        "Centro SAP": _txt(df, c("Centro")).map(lambda v: v.upper() if isinstance(v, str) and v else None),
        "Depósito SAP": _txt(df, c("Depósito")).map(lambda v: v.upper() if isinstance(v, str) and v else None),
        "Canal cód.": cod, "_bloq": lista_n.str.contains(cfg["texto_lista_bloqueada"], regex=False),
        "_lib": lista_n.str.contains(cfg["texto_lista_liberada"], regex=False),
        "Bloqueio": _txt(df, c("Bloq.Fat.Fornecimento")), "Qtd": qtd,
    })
    q = {"linhas_lidas": int(len(df)), "sem_remessa": int(it["Remessa"].isna().sum())}
    it = it[it["Remessa"].notna()]
    g = it.groupby("Remessa", sort=False)
    out = g.agg({"Criada em": "min", "Tipo doc.vendas": "first", "Transportadora": "first", "Incoterm": "first",
                 "Escritório de vendas": "first", "Centro SAP": "first", "Depósito SAP": "first",
                 "Canal cód.": "first", "_bloq": "max", "_lib": "max", "Bloqueio": _junta, "Qtd": "sum"})
    out["Itens"] = g.size()
    out = out.reset_index()
    out["Lista"] = np.select([out["_bloq"].astype(bool), out["_lib"].astype(bool)], ["Bloqueada", "Liberada"], "")
    q["remessas_sem_lista"] = int((out["Lista"] == "").sum())
    out = out[out["Lista"] != ""].copy()
    out.loc[out["Lista"] != "Bloqueada", "Bloqueio"] = None
    out["Canal"] = _canal_sap(out["Canal cód."], cfg, out["Centro SAP"], regras)
    pc = {_cod(k) for k in (cfg.get("canais_pelo_centro") or [])}
    q["canal_pelo_centro"] = {str(k): int(v) for k, v in out.loc[out["Canal cód."].isin(pc), "Canal cód."].value_counts().items()}
    nao = out[out["Canal"].isna()]["Canal cód."].fillna("(vazio)").value_counts()
    q["canais_nao_mapeados"] = {str(k): int(v) for k, v in nao.items()}
    out["Canal"] = out["Canal"].where(out["Canal"].notna(), out["Canal cód."].map(lambda x: f"Canal {x}" if isinstance(x, str) and x else "(sem canal)"))
    out["Qtd"] = out["Qtd"].round(3)
    out["Criada em"] = _iso_s(pd.to_datetime(out["Criada em"]))
    out = out[COLS_ZSD].reset_index(drop=True)
    d = pd.to_datetime(out["Criada em"], errors="coerce")
    q.update({"remessas": int(len(out)), "liberadas": int((out["Lista"] == "Liberada").sum()),
              "bloqueadas": int((out["Lista"] == "Bloqueada").sum()),
              "criacao_min": _iso(d.min()), "criacao_max": _iso(d.max())})
    data_ext, q["data_extracao_origem"] = _data_ext_sap(nome_arquivo)
    return out, q, data_ext


def tratar_vl06o(df_bruto: pd.DataFrame, regras: dict, nome_arquivo: str = ""):
    """VL06O (1 linha por item) -> (1 linha por Remessa, qualidade, data_extracao).
    Status SM (coluna 'St.mov.mercadorias'): 'A' se algum item ainda está aberto (não faturado), 'C' se todos
    concluídos. 'Data SM' é a data da saída de mercadorias: realizada quando o status é C, planejada quando A.
    Data de criação e Incoterm não vêm da VL06O (o Incoterm vem da ZSD042, pela Remessa)."""
    cfg = _cfg_sap(regras)
    df = df_bruto.copy()
    c = lambda *n: _achar_col(df, n)
    rem = _txt(df, c("Remessa")).map(lambda v: _cod(re.sub(r"\.0+$", "", v)) if isinstance(v, str) and v else None)
    sm = _txt(df, c("St.mov.mercadorias")).map(lambda v: v.upper() if isinstance(v, str) and v else None)
    cod = _txt(df, c("Canal distribuição")).map(_cod)
    qtd = parse_decimal_br(df[c("Qtd.remessa")]) if c("Qtd.remessa") else pd.Series(np.nan, index=df.index)
    it = pd.DataFrame({
        "Remessa": rem, "Centro SAP": _txt(df, c("Centro")).map(lambda v: v.upper() if isinstance(v, str) and v else None),
        "Depósito SAP": _txt(df, c("Depósito")).map(lambda v: v.upper() if isinstance(v, str) and v else None), "Canal cód.": cod,
        "_a": sm.eq("A"), "_c": sm.eq("C"),
        "Data SM": _data_sap(df[c("Data SM")]) if c("Data SM") else pd.Series(pd.NaT, index=df.index),
        "Qtd": qtd,
    })
    q = {"linhas_lidas": int(len(df)), "sem_remessa": int(it["Remessa"].isna().sum())}
    it = it[it["Remessa"].notna()]
    g = it.groupby("Remessa", sort=False)
    out = g.agg({"Centro SAP": "first", "Depósito SAP": "first", "Canal cód.": "first", "_a": "max", "_c": "max",
                 "Data SM": "min", "Qtd": "sum"})
    out["Itens"] = g.size()
    out = out.reset_index()
    out["Status SM"] = np.select([out["_a"].astype(bool), out["_c"].astype(bool)], ["A", "C"], "")
    out["Canal"] = _canal_sap(out["Canal cód."], cfg, out["Centro SAP"], regras)
    out["Canal"] = out["Canal"].where(out["Canal"].notna(), out["Canal cód."].map(lambda x: f"Canal {x}" if isinstance(x, str) and x else "(sem canal)"))
    out["Qtd"] = out["Qtd"].round(3)
    out["Data SM"] = _iso_s(pd.to_datetime(out["Data SM"]))
    out = out[COLS_VL].reset_index(drop=True)
    d = pd.to_datetime(out["Data SM"], errors="coerce")
    q.update({"remessas": int(len(out)), "sm_concluida": int((out["Status SM"] == "C").sum()),
              "sm_aberta": int((out["Status SM"] == "A").sum()), "sm_sem_status": int((out["Status SM"] == "").sum()),
              "data_sm_min": _iso(d.min()), "data_sm_max": _iso(d.max())})
    data_ext, q["data_extracao_origem"] = _data_ext_sap(nome_arquivo)
    return out, q, data_ext


def ler_tratada_sap(conteudo: bytes) -> pd.DataFrame:
    """tratada.csv(.gz) do histórico SAP -> DataFrame (texto; Itens e Qtd numéricos)."""
    if conteudo[:2] == b"\x1f\x8b":
        conteudo = gzip.decompress(conteudo)
    df = pd.read_csv(io.BytesIO(conteudo), sep=";", dtype=str, encoding="utf-8-sig")
    for c in ("Itens", "Qtd"):
        if c in df.columns:
            df[c] = pd.to_numeric(df[c], errors="coerce")
    return df


def wms_para_sap(dash: dict | None, tratada: pd.DataFrame | None = None) -> dict | None:
    """O que o cruzamento com o SAP precisa do WMS: todos os pedidos da base tratada, as transferências
    (O PROPRIO) e o início do período coberto (menor 'Data referência', no total e por canal)."""
    if not dash:
        return None
    ped = None
    if tratada is not None:
        ped = tratada[[c for c in ("Pedido de Venda", "Canal", "Centro", "Depósito", "Status Cockpit", "Cadastrada em")
                       if c in tratada.columns]].copy()
    return {"pedidos": ped, "transferencias": _df_registros(dash.get("transferencias")),
            "fora_do_escopo": list(((dash.get("qualidade") or {}).get("pedidos_fora_do_escopo")) or []),
            "inicio": ((dash.get("meta") or {}).get("periodo_base") or {}).get("inicio"),
            "inicio_por_canal": ((dash.get("meta") or {}).get("periodo_base") or {}).get("inicio_por_canal") or {},
            "data_extracao": (dash.get("meta") or {}).get("data_extracao"),
            "arquivo": (dash.get("meta") or {}).get("arquivo")}


def _df_do_json(b: dict | None) -> dict | None:
    if not b:
        return None
    df = pd.DataFrame(b["tratada"]["rows"], columns=b["tratada"]["cols"])
    todas = COLS_VL if "Status SM" in df.columns else COLS_ZSD
    df = df.reindex(columns=todas)
    for c in df.columns:
        if c not in ("Itens", "Qtd"):
            df[c] = df[c].astype(object).where(df[c].notna(), None)
    return {"df": df, "meta": b["meta"]}


def _integracao_sap(z: pd.DataFrame, idx: pd.DataFrame, alvo: float) -> dict:
    """Tempo de integração SAP → WMS: horas da criação da remessa no SAP ('Criada em' da ZSD042) até o cadastro do
    pedido no WMS ('Cadastrada em'), só para remessas que estão nas duas bases (qualquer lista). Negativo (cadastro
    antes da criação) = inconsistente, fora das contas. Por canal (do SAP) e centro do SAP, com 'TODOS' nos totais."""
    cad = pd.to_datetime(z["Remessa"].map(idx["Cadastrada em"]) if "Cadastrada em" in idx.columns else pd.Series(pd.NaT, index=z.index),
                         errors="coerce")
    h = (cad - z["_t"]).dt.total_seconds() / 3600
    ambos = cad.notna() & z["_t"].notna()
    ok = ambos & (h >= 0)
    y = pd.DataFrame({"Canal": z["Canal"].fillna("(sem canal)"), "Centro": z["Centro SAP"].fillna("(sem centro)"), "h": h})[ok]

    def st(s):
        q = _quantis(s.values)
        acima = int((s > alvo).sum())
        return {"remessas": q["n"], "mediana_h": q["mediana"], "p90_h": q["p90"], "acima_alvo": acima,
                "pct_acima": round(acima / q["n"], 4) if q["n"] else None}
    grupos = []
    if len(y):
        grupos.append({"Canal": "TODOS", "Centro": "TODOS", **st(y["h"])})
        for canal, g in y.groupby("Canal"):
            grupos.append({"Canal": canal, "Centro": "TODOS", **st(g["h"])})
            for centro, gc in g.groupby("Centro"):
                grupos.append({"Canal": canal, "Centro": centro, **st(gc["h"])})
    return {"alvo_horas": alvo, "remessas_nas_duas_bases": int(ambos.sum()), "inconsistentes": int((ambos & (h < 0)).sum()),
            "janela": {"inicio": _iso(z["_t"].min()), "fim": _iso(z["_t"].max())}, "grupos": grupos}


def _divergencia_canal(z: pd.DataFrame, idx: pd.DataFrame, max_exemplos: int = 200) -> dict:
    """Remessas da ZSD042 que estão no WMS (pedidos, não transferências): canal do WMS (regra do centro) × canal do
    SAP (Canal distribuição). O canal do SAP continua valendo nas visões do SAP; isto só confere a regra do WMS.
    Exemplos só com Remessa, centro/depósito e canais (nada de cliente)."""
    cw = z["Remessa"].map(idx["Canal"]) if len(idx) else pd.Series(None, index=z.index, dtype=object)
    ok = cw.notna() & z["Canal"].notna()
    d = z.assign(**{"Canal WMS": cw, "Canal SAP": z["Canal"]})[ok]
    dv = d[d["Canal WMS"] != d["Canal SAP"]].sort_values("Remessa")
    pares = (dv["Canal WMS"].astype(str) + " → " + dv["Canal SAP"].astype(str)).value_counts()
    ex = dv.reindex(columns=["Remessa", "Centro WMS", "Depósito WMS", "Canal WMS", "Canal SAP"]).head(max_exemplos)
    return {"remessas_comparadas": int(len(d)), "total": int(len(dv)),
            "por_par": {str(k): int(v) for k, v in pares.items()}, "exemplos": _registros(ex)}


def _conferir_vl06o(vl: dict | None, idx: pd.DataFrame, cruza: bool, cfg: dict | None = None) -> dict:
    """VL06O × WMS pela Remessa = Pedido de Venda (pedidos e transferências): quantas cruzam e se o centro bate.
    Centros equivalentes ('centros_sap_wms', ex. SAP B125 = WMS B124) contam como iguais."""
    cfg = cfg or {}
    if not vl:
        return {"cruzado": False, "motivo": "sem VL06O"}
    v = vl["df"].drop_duplicates("Remessa", keep="last")
    if not cruza or not len(idx):
        return {"cruzado": False, "motivo": "sem base WMS", "remessas_vl06o": int(len(v))}
    no = v["Remessa"].isin(idx.index)
    x = v[no]
    cw = x["Remessa"].map(idx["Centro"])
    cs = centro_sap_para_wms(x["Centro SAP"], cfg)
    igual = cw.astype(str) == cs.astype(str)
    equiv = int((igual & (cs.astype(str) != x["Centro SAP"].astype(str).str.upper())).sum())
    pares = (cw.fillna("(vazio)").astype(str) + " → " + x["Centro SAP"].fillna("(vazio)").astype(str))[~igual].value_counts()
    return {"cruzado": True, "remessas_vl06o": int(len(v)), "cruzadas": int(no.sum()), "sem_wms": int((~no).sum()),
            "centro_igual": int(igual.sum()), "centro_equivalente": equiv, "centro_diferente": int((~igual).sum()),
            "pares_centro_diferente": {str(k): int(val) for k, val in pares.head(30).items()}}


def _plano_vl06o(vl: dict, chaves_transf: set) -> dict:
    """VL06O por dia da Data SM × centro × status da SM (C concluído, A aberto) × se a remessa é uma transferência
    do WMS (O PROPRIO). 'hoje' = dia da extração da VL06O: atrasada = Data SM antes de hoje e status A."""
    v = vl["df"]
    dia = v["Data SM"].map(lambda x: x[:10] if isinstance(x, str) and x else None)
    st = v["Status SM"].map(lambda s: s if s in ("A", "C") else "?")
    y = pd.DataFrame({"data": dia, "Centro": v["Centro SAP"].fillna("(sem centro)"), "status": st,
                      "transf": v["Remessa"].isin(chaves_transf)})
    sem_data = int(y["data"].isna().sum())
    y = y[y["data"].notna()]
    g = (y.groupby(["data", "Centro", "status", "transf"]).size().rename("remessas").reset_index()
         if len(y) else pd.DataFrame(columns=["data", "Centro", "status", "transf", "remessas"]))
    return {"hoje": str(vl["meta"].get("data_extracao") or "")[:10] or None, "sem_data_sm": sem_data,
            "transferencias_wms": int(y["transf"].sum()), "cubo": _registros(g)}


def resumir_plano_vl06o(plano: dict, so_transferencias: bool = False) -> dict:
    """Por centro: concluídas, abertas, atrasadas (Data SM < hoje e A) e % de aderência = concluídas / planejadas
    com Data SM até hoje (inclusive). Mesma conta do painel."""
    hoje = plano["hoje"]
    out: dict = {}
    for r in (dict(zip(plano["cubo"]["cols"], x)) for x in plano["cubo"]["rows"]):
        if so_transferencias and not r["transf"]:
            continue
        o = out.setdefault(r["Centro"], {"concluidas": 0, "abertas": 0, "atrasadas": 0, "ate_hoje": 0, "concluidas_ate_hoje": 0})
        n = int(r["remessas"])
        if r["status"] == "C":
            o["concluidas"] += n
        elif r["status"] == "A":
            o["abertas"] += n
            if hoje and r["data"] < hoje:
                o["atrasadas"] += n
        if hoje and r["data"] <= hoje and r["status"] in ("A", "C"):
            o["ate_hoje"] += n
            o["concluidas_ate_hoje"] += n if r["status"] == "C" else 0
    for o in out.values():
        o["aderencia"] = round(o["concluidas_ate_hoje"] / o["ate_hoje"], 4) if o["ate_hoje"] else None
    return out


def montar_sap(zsd: dict | None, vl: dict | None, wms: dict | None, regras: dict) -> dict:
    """Cruza a última ZSD042 e a última VL06O com a base do WMS e monta o sap.json.

    zsd / vl = {"df": tratada, "meta": {"arquivo", "data_extracao", "qualidade"}}; wms = wms_para_sap().
    - ZSD042 'Liberadas' que não estão no WMS: 'Pendente de integração no WMS' (se a remessa foi criada
      antes do início do período da base WMS, na data de referência do canal, 'Fora do período da base WMS'); 'Bloqueadas': 'Bloqueada no SAP'.
    - Transferências (O PROPRIO) cruzadas com a VL06O: status da SM, data, incoterm (FOB), centro/depósito SAP."""
    cfg = _cfg_sap(regras)
    st, smr = cfg["status"], cfg["status_sm"]
    cruza = bool(wms and wms.get("pedidos") is not None)
    ext_wms = pd.Timestamp(wms["inicio"]).normalize() - pd.Timedelta(hours=float(cfg["margem_cobertura_horas"])) \
        if cruza and wms.get("inicio") else None

    # ---- WMS: chave -> centro / depósito / etapa
    idx = pd.DataFrame(columns=["Centro", "Depósito", "Canal", "Status Cockpit", "Cadastrada em"])
    if cruza:
        partes = []
        for k in ("pedidos", "transferencias"):
            x = wms.get(k)
            if x is not None and len(x):
                x = x.copy()
                x["_k"] = _chave_doc(x["Pedido de Venda"])
                if k == "transferencias":   # transferência (O PROPRIO) não tem canal de venda: fora da conferência
                    x["Canal"] = None
                x = x.dropna(subset=["_k"]).reindex(columns=["_k", "Centro", "Depósito", "Canal", "Status Cockpit", "Cadastrada em"])
                x["Cadastrada em"] = pd.to_datetime(x["Cadastrada em"], errors="coerce")
                partes.append(x)
        if partes:
            idx = pd.concat(partes).drop_duplicates("_k", keep="last").set_index("_k")

    fora_wms = set(wms.get("fora_do_escopo") or []) if cruza else set()
    z_ok, vz = zsd is not None, None
    zsd_out = None
    z = None
    if z_ok:
        z = zsd["df"].copy()
        z["_t"] = pd.to_datetime(z["Criada em"], errors="coerce")
        z["Centro WMS"] = z["Remessa"].map(idx["Centro"]) if cruza else None
        # fora do WMS: centro esperado no WMS pela equivalência SAP→WMS (ex. B125 → B124), para os filtros de centro
        z["Centro WMS"] = (z["Centro WMS"] if cruza else pd.Series(None, index=z.index, dtype=object)).where(
            lambda c: c.notna(), centro_sap_para_wms(z["Centro SAP"], cfg))
        z["Depósito WMS"] = z["Remessa"].map(idx["Depósito"]) if cruza else None
        z["Status WMS"] = z["Remessa"].map(idx["Status Cockpit"]) if cruza else None
        if cruza and fora_wms:
            z["Status WMS"] = z["Status WMS"].where(z["Status WMS"].notna() | ~z["Remessa"].isin(fora_wms), "Fora do escopo do Cockpit")
        fora = fora_wms
        # pedido que o WMS recebeu mas o Cockpit não acompanha (outro depósito): existe no WMS, não é pendência
        no_wms = (z["Remessa"].isin(idx.index) | z["Remessa"].isin(fora)) if cruza else pd.Series(False, index=z.index)
        bloq = z["Lista"].eq("Bloqueada")
        antiga = (z["_t"] < ext_wms) if ext_wms is not None else pd.Series(False, index=z.index)
        # cada canal tem o seu início (data de referência por canal): vale o do canal da remessa, se houver
        for canal, ini in ((wms or {}).get("inicio_por_canal") or {}).items():
            if cruza and ini:
                ini_c = pd.Timestamp(ini).normalize() - pd.Timedelta(hours=float(cfg["margem_cobertura_horas"]))
                antiga = antiga.where(z["Canal"] != canal, z["_t"] < ini_c)
        z["Status SAP"] = np.select(
            [bloq, pd.Series(not cruza, index=z.index), no_wms, antiga],
            [st["bloqueada"], st["sem_base_wms"], st["no_wms"], st["fora_periodo"]], st["pendente"])
        resumo = (z.groupby(["Canal", "Status SAP"]).agg(remessas=("Remessa", "size"), itens=("Itens", "sum"))
                  .reset_index())
        lista = z[z["Status SAP"].isin([st["pendente"], st["bloqueada"], st["fora_periodo"]])].sort_values("_t")
        cols_l = ["Remessa", "Status SAP", "Canal", "Canal cód.", "Centro SAP", "Depósito SAP", "Centro WMS",
                  "Depósito WMS", "Status WMS", "Criada em", "Transportadora", "Incoterm", "Bloqueio",
                  "Tipo doc.vendas", "Itens", "Qtd"]
        mapa = None
        integ = z[z["Status SAP"] == st["no_wms"]]
        if cruza and len(integ):
            mapa = (integ.groupby(["Centro SAP", "Depósito SAP", "Centro WMS", "Depósito WMS"], dropna=False)
                    .size().rename("remessas").reset_index().sort_values("remessas", ascending=False))
        div_canal = _divergencia_canal(z, idx) if cruza else None
        zsd_out = {
            "resumo": _registros(resumo), "remessas": _registros(lista[cols_l]),
            "mapa_centros": _registros(mapa) if mapa is not None else None,
            "cobertura": {"inicio_wms": ext_wms.strftime("%Y-%m-%dT%H:%M:%S") if ext_wms is not None else None,
                          "cruzado_com_wms": cruza},
            "integracao": _integracao_sap(z, idx, float(cfg["integracao_alvo_horas"])) if cruza else None,
        }

    # ---- transferências (O PROPRIO) x VL06O
    tf_out = tf_res = None
    tf = wms.get("transferencias") if wms else None
    if tf is not None and len(tf):
        t = tf.reindex(columns=["Pedido de Venda", "Tipo", "Centro", "Depósito", "Status Cockpit", "Status WMS",
                                "Transportadora", "Carga"]).copy()
        t.insert(0, "Chave", _chave_doc(t["Pedido de Venda"]))
        v = vl["df"].drop_duplicates("Remessa", keep="last").set_index("Remessa") if vl else None
        k = t["Chave"]
        sm = k.map(v["Status SM"]) if v is not None else pd.Series(None, index=t.index, dtype=object)
        t["SM"] = np.select([sm.eq("C"), sm.eq("A"), sm.notna() & ~sm.isin(["C", "A"]) & k.isin(v.index if v is not None else [])],
                            [smr["C"], smr["A"], "Sem status"], smr["sem"])
        dia = lambda s: s.map(lambda x: x[:10] if isinstance(x, str) else None)   # datas da SM sem horário
        t["Data SM"] = dia(k.map(v["Data SM"])) if v is not None else None
        # Saída de mercadorias: a Data SM vale como data efetiva quando o status é C (concluído); em A é só a planejada
        t["Saída Mercads."] = t["Data SM"].where(t["SM"] == smr["C"], None) if v is not None else None
        t["Centro VL06O"] = k.map(v["Centro SAP"]) if v is not None else None
        t["Depósito VL06O"] = k.map(v["Depósito SAP"]) if v is not None else None
        zi = z.drop_duplicates("Remessa", keep="last").set_index("Remessa") if z is not None else None
        t["Incoterm"] = k.map(zi["Incoterm"]) if zi is not None else pd.Series(None, index=t.index, dtype=object)   # FOB: só na ZSD042
        fob = t["Incoterm"].map(lambda x: normalizar_texto(x) == normalizar_texto(cfg["incoterm_fob"]) if x else False)
        t["FOB"] = fob
        tf_out = _registros(t)
        tf_res = {
            "total": int(len(t)), "concluidas": int((t["SM"] == smr["C"]).sum()),
            "abertas": int((t["SM"] == smr["A"]).sum()), "sem_vl06o": int((t["SM"] == smr["sem"]).sum()),
            "fob": int(fob.sum()), "com_incoterm": int(t["Incoterm"].notna().sum()),
        }

    plano = None
    if vl:
        chaves_tf = set(_chave_doc(tf["Pedido de Venda"]).dropna()) if tf is not None and len(tf) else set()
        plano = _plano_vl06o(vl, chaves_tf)
    qual = {"zsd042": (zsd["meta"].get("qualidade") if zsd else None),
            "vl06o": (vl["meta"].get("qualidade") if vl else None)}
    integ = (zsd_out or {}).get("integracao")
    if integ:
        qual["integracao"] = {"inconsistentes": integ["inconsistentes"]}
    if z_ok and cruza:
        qual["divergencia_canal"] = div_canal
    qual["vl06o_wms"] = _conferir_vl06o(vl, idx, cruza, cfg)

    bases = {}  # as bases tratadas seguem no sap.json para refazer o cruzamento no navegador (VL06O: só o necessário)
    for nome, b in (("zsd042", zsd), ("vl06o", vl)):
        if b:
            d = b["df"]
            if nome == "vl06o":
                manter = ["Remessa", "Centro SAP", "Depósito SAP", "Status SM", "Data SM"]
                d = d.reindex(columns=manter).copy()
                d["Data SM"] = d["Data SM"].astype(object).map(lambda v: v[:10] if isinstance(v, str) else v)
            d = d.astype(object).where(d.notna(), None)
            bases[nome] = {"meta": b["meta"], "tratada": {"cols": list(d.columns), "rows": d.values.tolist()}}
    return {
        "meta": {
            "versao_pipeline": VERSAO_PIPELINE, "versao_regras": regras.get("versao_regras"),
            "processado_em": datetime.now(TZ_BR).strftime("%Y-%m-%dT%H:%M:%S"),
            "zsd042": ({k: zsd["meta"].get(k) for k in ("arquivo", "data_extracao")} | {"remessas": int(len(zsd["df"]))}) if zsd else None,
            "vl06o": ({k: vl["meta"].get(k) for k in ("arquivo", "data_extracao")}
                      | {"remessas": int(len(vl["df"])),
                         "data_sm_min": (vl["meta"].get("qualidade") or {}).get("data_sm_min"),
                         "data_sm_max": (vl["meta"].get("qualidade") or {}).get("data_sm_max")}) if vl else None,
            "principal": {"data_extracao": wms.get("data_extracao"), "arquivo": wms.get("arquivo"),
                          "inicio": wms.get("inicio")} if wms else None,
            "config": {"status": st, "status_sm": smr, "incoterm_fob": cfg["incoterm_fob"],
                       "canais_distribuicao": cfg["canais_distribuicao"],
                       "margem_cobertura_horas": cfg["margem_cobertura_horas"],
                       "idade_pendente_atencao_horas": cfg["idade_pendente_atencao_horas"],
                       "idade_pendente_critica_horas": cfg["idade_pendente_critica_horas"],
                       "integracao_alvo_horas": cfg["integracao_alvo_horas"]},
        },
        "qualidade": qual,
        "zsd042": zsd_out,
        "transferencias": tf_out,
        "transferencias_resumo": tf_res,
        "vl06o_plano": plano,
        "bases": bases,
    }


def processar_sap(conteudo: bytes, nome_arquivo: str, regras: dict, wms: dict | None = None,
                  sap_anterior: dict | None = None):
    """Ponto de entrada de uma base SAP (ZSD042 ou VL06O): bytes -> (tipo, tratada, sap_dict).
    `sap_anterior` (o sap.json na tela) traz a outra base já tratada, para o cruzamento completo."""
    tipo, bruto = ler_sap(conteudo, nome_arquivo)
    fn = tratar_zsd042 if tipo == "sap_zsd042" else tratar_vl06o
    df, q, data_ext = fn(bruto, regras, nome_arquivo)
    nova = {"df": df, "meta": {"arquivo": nome_arquivo.removesuffix(".gz"), "qualidade": q,
                               "data_extracao": pd.Timestamp(data_ext).strftime("%Y-%m-%dT%H:%M:%S")}}
    ant = (sap_anterior or {}).get("bases", {})
    zsd = nova if tipo == "sap_zsd042" else _df_do_json(ant.get("zsd042"))
    vl = nova if tipo == "sap_vl06o" else _df_do_json(ant.get("vl06o"))
    return tipo, df, montar_sap(zsd, vl, wms, regras)


def recruzar_sap(sap: dict, wms: dict | None, regras: dict) -> dict:
    """Refaz o cruzamento de um sap.json já montado com outra base do WMS (quando só o WMS muda)."""
    b = sap.get("bases", {})
    return montar_sap(_df_do_json(b.get("zsd042")), _df_do_json(b.get("vl06o")), wms, regras)

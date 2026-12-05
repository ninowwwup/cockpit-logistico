# -*- coding: utf-8 -*-
"""Leitura e tratamento das exportações do SAP (arquivo local texto / planilha).

Gera um DataFrame (tudo texto) com os MESMOS cabeçalhos das planilhas de amostra,
datas dd/mm/aaaa, números no padrão pt-BR e colunas sensíveis anonimizadas.
Sem dependência de SAP nem de rede.
"""
from __future__ import annotations

import csv
import datetime as dt
import re
import unicodedata
from pathlib import Path

import pandas as pd

COLUNAS = {
    "ZSD042": [
        "Remessa", "Tipo doc.vendas", "Criado em", "Data de criação", "Hora da criação",
        "Preço crédito", "Nome", "Nome.1", "Material", "Qtd.remessa", "Documento referência",
        "Incoterms", "Escritório de vendas", "Região", "Centro", "Depósito",
        "Canal distribuição", "Bloq.Fat.Fornecimento", "Tipo de Lista",
    ],
    "VL06O": [
        "Remessa", "Documento de compras", "Centro", "Depósito", "Recebedor mercadoria",
        "Nome recebedor merc.", "Qtd.remessa", "Material", "Canal distribuição", "Criado por",
        "Denominação de item", "Item", "Data SM", "UMB", "Status do picking",
        "St.atvd.admin.depós.", "St.mov.mercadorias",
    ],
}

# Colunas opcionais da VL06O: mantidas se vierem, sem aviso. O cockpit usa só Data SM e St.mov.mercadorias
# (a Data SM é a data da saída de mercadorias; o Incoterm vem da ZSD042).
EXTRAS_CONHECIDAS = ["Data de criação", "Data efetiva SM", "Incoterms"]

# LISTA BRANCA enviada ao repositório público: só o que o pipeline usa (Nome.1 = transportadora, fica). Todo o resto
# (cliente, preço, recebedor, usuário, região...) é DESCARTADO aqui, na origem, antes de qualquer envio.
# Deve ser igual a config/regras.json › colunas_publicaveis (sap_zsd042 / sap_vl06o); um teste confere.
MANTER = {
    "zsd042": ["Remessa", "Tipo de Lista", "Data de criação", "Criado em", "Hora da criação", "Canal distribuição",
               "Qtd.remessa", "Tipo doc.vendas", "Nome.1", "Transportadora", "Incoterms", "Incoterm",
               "Escritório de vendas", "Centro", "Depósito", "Bloq.Fat.Fornecimento"],
    "vl06o": ["Remessa", "St.mov.mercadorias", "Canal distribuição", "Qtd.remessa", "Centro", "Depósito", "Data SM"],
}

_CHAVES_DATA = {"criadoem", "datadecriacao", "datasm", "dataefetivasm", "saidamerc"}
_CHAVES_HORA = {"horadacriacao"}
_CHAVES_NUM = {"precocredito", "qtdremessa"}
_CHAVES_PRECO = {"precocredito"}


def chave(texto) -> str:
    """Normaliza um cabeçalho: sem acento, minúsculo, só letras/dígitos."""
    s = unicodedata.normalize("NFKD", str(texto))
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]", "", s.lower())


class ErroParse(Exception):
    pass


# ----------------------------------------------------------------- leitura bruta
def ler_texto(caminho) -> str:
    dados = Path(caminho).read_bytes()
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return dados.decode(enc)
        except UnicodeDecodeError:
            continue
    return dados.decode("latin-1", errors="replace")


def _so_separador(linha: str) -> bool:
    return not re.sub(r"[\s\-_=+|*.]", "", linha)


def _dividir(linha: str) -> list[str]:
    if "\t" in linha:
        partes = linha.split("\t")
    elif linha.lstrip().startswith("|"):
        partes = linha.split("|")
    else:
        partes = re.split(r"\s{2,}", linha)
    partes = [p.strip().strip("|").strip() for p in partes]
    return partes


def linhas_de_texto(texto: str) -> list[list[str]]:
    """Quebra o texto em células, descartando linhas vazias e separadores (----)."""
    out = []
    for bruta in texto.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if not bruta.strip() or _so_separador(bruta):
            continue
        out.append(_dividir(bruta))
    return out


def celula_para_texto(v) -> str:
    """Converte célula de planilha (pandas/openpyxl) em texto."""
    if v is None or (isinstance(v, float) and v != v) or v is pd.NaT:
        return ""
    if isinstance(v, pd.Timestamp) or isinstance(v, dt.datetime):
        return v.strftime("%d/%m/%Y")
    if isinstance(v, dt.date):
        return v.strftime("%d/%m/%Y")
    if isinstance(v, dt.time):
        return v.strftime("%H:%M:%S")
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def linhas_de_planilha(caminho) -> list[list[str]]:
    df = pd.read_excel(caminho, header=None, dtype=object)
    return [[celula_para_texto(c) for c in linha] for linha in df.itertuples(index=False)]


# ----------------------------------------------------------------- normalização
def norm_data(v: str) -> str:
    s = (v or "").strip()
    if not s or re.fullmatch(r"[0.\-/ ]+", s):
        return ""
    m = re.fullmatch(r"(\d{2})[./-](\d{2})[./-](\d{4})(?:[ T].*)?", s)
    if m:
        return f"{m[1]}/{m[2]}/{m[3]}"
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?", s)
    if m:
        return f"{m[3]}/{m[2]}/{m[1]}"
    m = re.fullmatch(r"(\d{4})(\d{2})(\d{2})", s)
    if m:
        return f"{m[3]}/{m[2]}/{m[1]}"
    m = re.fullmatch(r"(\d{2})[./-](\d{2})[./-](\d{2})", s)
    if m:
        return f"{m[1]}/{m[2]}/20{m[3]}"
    return s


def norm_hora(v: str) -> str:
    s = (v or "").strip()
    m = re.fullmatch(r"(\d{2})[:.](\d{2})(?:[:.](\d{2}))?", s)
    if m:
        return f"{m[1]}:{m[2]}:{m[3] or '00'}"
    m = re.fullmatch(r"(\d{2})(\d{2})(\d{2})", s)
    if m:
        return f"{m[1]}:{m[2]}:{m[3]}"
    return s


def _para_float(v: str, modo: str):
    s = (v or "").strip().replace(" ", "").replace(" ", "")
    if not s:
        return None
    neg = False
    if s.endswith("-"):  # sinal negativo à direita (padrão SAP)
        neg, s = True, s[:-1]
    if s.startswith("-"):
        neg, s = True, s[1:]
    if modo == "ptbr":
        s = s.replace(".", "").replace(",", ".")
    elif modo == "en":
        s = s.replace(",", "")
    else:  # auto
        if "," in s and "." in s:
            if s.rfind(",") > s.rfind("."):
                s = s.replace(".", "").replace(",", ".")
            else:
                s = s.replace(",", "")
        elif "," in s:
            s = s.replace(",", ".")
        elif s.count(".") > 1:
            s = s.replace(".", "")
    try:
        n = float(s)
    except ValueError:
        return v  # devolve o original (não numérico)
    return -n if neg else n


def norm_numero(v: str, modo: str = "auto", preco: bool = False) -> str:
    n = _para_float(v, modo)
    if n is None:
        return ""
    if isinstance(n, str):
        return n
    if preco:
        return f"{n:.2f}".replace(".", ",")
    if float(n).is_integer():
        return str(int(n))
    return f"{n:.3f}".rstrip("0").rstrip(".").replace(".", ",")


# ----------------------------------------------------------------- montagem
def _pontuar(celulas: list[str]) -> tuple[int, str | None]:
    """Quantas células do cabeçalho candidato batem com cada tipo."""
    ks = {chave(c) for c in celulas if c}
    melhor, tipo = 0, None
    for t, cols in COLUNAS.items():
        n = len(ks & {chave(c) for c in cols})
        if n > melhor:
            melhor, tipo = n, t
    return melhor, tipo


def detectar_tipo(colunas) -> str | None:
    ks = {chave(c) for c in colunas}
    if "tipodelista" in ks and "canaldistribuicao" in ks:
        return "ZSD042"
    if "stmovmercadorias" in ks:
        return "VL06O"
    return None


def montar_df(linhas: list[list[str]], tipo: str | None = None, modo_numero: str = "auto"):
    """Devolve (df, tipo, avisos). `linhas` = células já separadas (cabeçalho incluso)."""
    avisos: list[str] = []
    ini, melhor = None, 0
    for i, cel in enumerate(linhas[:60]):
        pont, t = _pontuar(cel)
        if pont > melhor and (tipo is None or t == tipo):
            ini, melhor = i, pont
    if ini is None or melhor < 5:
        raise ErroParse("Não encontrei a linha de cabeçalho da exportação SAP (colunas esperadas ausentes).")

    cab_bruto = linhas[ini]
    off = 0
    while off < len(cab_bruto) and cab_bruto[off] == "":
        off += 1
    cab = cab_bruto[off:]
    while cab and cab[-1] == "":
        cab.pop()

    # cabeçalhos duplicados -> Nome, Nome.1, ...
    vistos: dict[str, int] = {}
    cab_unico = []
    for c in cab:
        n = vistos.get(c, 0)
        vistos[c] = n + 1
        cab_unico.append(c if n == 0 else f"{c}.{n}")

    tipo = tipo or detectar_tipo(cab_unico) or _pontuar(cab)[1]
    canon = {chave(c): c for c in COLUNAS[tipo] + EXTRAS_CONHECIDAS}
    nomes, usados = [], set()
    for c in cab_unico:
        n = canon.get(chave(c), c)
        if n in usados:  # evita colisão de nomes após mapear
            n = c
        usados.add(n)
        nomes.append(n)

    dados = []
    for cel in linhas[ini + 1:]:
        sem_off = cel[off:] if all(x == "" for x in cel[:off]) else cel
        if _pontuar(sem_off)[0] >= max(5, melhor - 2):
            continue  # cabeçalho repetido (quebra de página)
        linha = (sem_off + [""] * len(nomes))[: len(nomes)]
        if not any(linha):
            continue
        dados.append(linha)

    df = pd.DataFrame(dados, columns=nomes, dtype=object)

    for col in list(df.columns):
        k = chave(col)
        if k in _CHAVES_DATA:
            df[col] = df[col].map(norm_data)
        elif k in _CHAVES_HORA:
            df[col] = df[col].map(norm_hora)
        elif k in _CHAVES_NUM:
            df[col] = df[col].map(lambda x, p=(k in _CHAVES_PRECO): norm_numero(x, modo_numero, p))
        elif col == "Item":
            df[col] = df[col].map(lambda x: (x.lstrip("0") or ("0" if x else "")))
        else:
            df[col] = df[col].map(lambda x: (x or "").strip())

    for c in COLUNAS[tipo]:
        if c not in df.columns:
            df[c] = ""
            avisos.append(f"Coluna esperada ausente na exportação: '{c}' (preenchida vazia).")
    extras = [c for c in df.columns if c not in COLUNAS[tipo]]
    # extras conhecidas (ex.: 'Data efetiva SM') ficam logo após as colunas base
    df = df[COLUNAS[tipo] + extras]
    for c in extras:
        if c not in EXTRAS_CONHECIDAS:
            avisos.append(f"Coluna extra mantida: '{c}'.")
    return df, tipo, avisos


def anonimizar(df: pd.DataFrame, tipo: str) -> pd.DataFrame:
    """Só as colunas da lista branca (MANTER) seguem; as demais são descartadas."""
    ok = {chave(c) for c in MANTER[tipo.lower()]}
    return df[[c for c in df.columns if chave(c) in ok]].copy()


def parse_arquivo(caminho, tipo: str | None = None, modo_numero: str = "auto"):
    """Lê .txt/.csv/.xls(x) exportado do SAP -> (df anonimizado, tipo, avisos)."""
    caminho = Path(caminho)
    if caminho.suffix.lower() in (".xlsx", ".xls", ".xlsm"):
        linhas, modo = linhas_de_planilha(caminho), "en"
    else:
        linhas, modo = linhas_de_texto(ler_texto(caminho)), modo_numero
    df, tipo, avisos = montar_df(linhas, tipo, modo)
    return anonimizar(df, tipo), tipo, avisos


def nome_arquivo(tipo: str, epoch_ms: int) -> str:
    return f"SAP_{tipo}_{int(epoch_ms)}.csv"


def gravar_csv(df: pd.DataFrame, destino) -> Path:
    destino = Path(destino)
    destino.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(destino, sep=";", index=False, encoding="utf-8-sig", quoting=csv.QUOTE_MINIMAL)
    return destino

"""
Motor de Navegantes (CD B127): lógica pura em pandas, a MESMA na Action e no navegador (Pyodide).

Bases do SAP:
    ZSD042  remessas ainda não faturadas (1 linha por item). É uma FOTO: a mais recente substitui a anterior.
    ZSD039  notas fiscais emitidas (1 linha por remessa). ACUMULADA: une por remessa.

Status: "1. Em Operação" (na foto da ZSD042 e sem nota), "2. Aguardando Lestra" (nota sem DT) e
"3. Faturado" (nota com DT). A nota sempre vence a foto. Remessa que sumiu da foto e não tem nota fica
"em transição" (fora dos totais). Fica fora de pipeline/ para que mudar aqui não reprocesse Minas Gerais.

Privacidade: só as colunas da lista branca (regras.json) são lidas, guardadas e enviadas; o nome do cliente
(coluna "Nome" da ZSD042, "Nome Cliente" da ZSD039) nunca entra.
"""
from __future__ import annotations

import gzip
import io
import json
import re
from datetime import datetime, timedelta

import pandas as pd

import cockpit

TIPOS = ("zsd042", "zsd039")
_ASSINATURA = {"zsd042": {"REMESSA", "TIPO DE LISTA", "CANAL DISTRIBUICAO"},
               "zsd039": {"DOC EXPED", "NO DA DT", "CENTRO"}}
# campo interno -> cabeçalhos aceitos (o primeiro é o nome usado na mensagem de erro)
_COLUNAS = {
    "zsd042": {"remessa": ["Remessa"], "data": ["Data de criação", "Criado em"], "centro": ["Centro"],
               "deposito": ["Depósito"], "transportadora": ["Nome.1", "Transportadora"], "uf": ["Região"],
               "material": ["Material"], "pecas": ["Qtd.remessa"], "valor": ["Preço crédito"]},
    "zsd039": {"remessa": ["Doc. Exped."], "data": ["DT Doc. Exped."], "data_nf": ["DT Emissão"], "centro": ["Centro"],
               "deposito": ["Depós."], "transportadora": ["Nome do Agente de Frete"], "uf": ["UF Destino"],
               "volumes": ["Qtd. Volumes"], "valor": ["Valor"], "lestra": ["Nº da DT"]},
}
_HORA = {"zsd042": "Hora da criação", "zsd039": "Hora de emissão NF-e"}
COLS_NOTAS = ["remessa", "data", "data_nf", "hora_nf", "deposito", "transportadora", "uf", "volumes", "valor",
              "lestra", "extraido_em"]
COLS_PEND = ["remessa", "data", "deposito", "transportadora", "uf", "material", "pecas", "valor", "extraido_em",
             "saiu_em"]
_NUMERICAS = ("volumes", "valor", "pecas")
_ISO = "%Y-%m-%dT%H:%M:%S"


# ----------------------------------------------------------------------------- leitura
def detectar(conteudo: bytes, nome: str = "") -> str:
    """'zsd042', 'zsd039' ou '' (só pelo cabeçalho, nunca pelo nome do arquivo)."""
    try:
        cols = cockpit._ler_tabela(bytes(conteudo), nome, so_cabecalho=True).columns
    except Exception:
        return ""
    nomes = {cockpit.normalizar_texto(c) for c in cols}
    return next((t for t in TIPOS if _ASSINATURA[t] <= nomes), "")


def anonimizar(conteudo: bytes, nome: str, tipo: str, regras: dict) -> str:
    """CSV só com a lista branca de colunas e sem as linhas sem remessa (linha de total). Idempotente."""
    chave = {cockpit.normalizar_texto(c) for c in _COLUNAS[tipo]["remessa"]}

    def mutar(cab, linhas):
        i = next((i for i, c in enumerate(cab) if cockpit.normalizar_texto(c) in chave), None)
        if i is not None:
            linhas[:] = [r for r in linhas if r[i].strip()]

    out, _ = cockpit._anonimizar_tabela(bytes(conteudo), nome, regras["colunas_publicaveis"][tipo], mutar)
    try:
        return out.decode("utf-8-sig")
    except UnicodeDecodeError:
        return out.decode("cp1252")


def _texto(s: pd.Series) -> pd.Series:
    return s.fillna("").astype(str).str.strip()


def _codigo(s: pd.Series) -> pd.Series:
    """Remessa / nº da DT: sem '.0' e sem zeros à esquerda; vazio ou só zeros vira ''."""
    return _texto(s).str.replace(r"\.0+$", "", regex=True).str.lstrip("0")


def _numero(s: pd.Series) -> pd.Series:
    t = _texto(s)
    negativo = t.str.endswith("-")          # o SAP escreve o sinal no fim
    n = cockpit.parse_decimal_br(t.str.rstrip("-")).fillna(0.0)
    return n.where(~negativo, -n)


def _datas(s: pd.Series) -> pd.Series:
    return cockpit._data_sap(s).dt.strftime("%Y-%m-%d").fillna("")


def tratar(csv_txt: str, tipo: str, regras: dict):
    """CSV (já na lista branca) -> (DataFrame tratado, data/hora mais recente de criação ou emissão | None).
    Valida colunas e centro; ValueError com mensagem curta."""
    df = cockpit._ler_tabela(csv_txt.encode("utf-8"), "base.csv")
    mapa = {cockpit.normalizar_texto(c): c for c in df.columns}
    col, faltando = {}, []
    for campo, nomes in _COLUNAS[tipo].items():
        achada = next((mapa[cockpit.normalizar_texto(n)] for n in nomes if cockpit.normalizar_texto(n) in mapa), None)
        if achada is None:
            faltando.append(nomes[0])
        else:
            col[campo] = achada
    if faltando:
        raise ValueError(f"Faltam colunas na {tipo.upper()}: {', '.join(faltando)}.")
    df = df[_codigo(df[col["remessa"]]) != ""]
    if df.empty:
        raise ValueError(f"A {tipo.upper()} não tem nenhuma linha com remessa.")
    centro = regras["centro"]
    outros = sorted(set(_texto(df[col["centro"]]).str.upper()) - {centro})
    if outros:
        raise ValueError(f"Esta base é do centro {outros[0] or '(vazio)'}, não de Navegantes ({centro}).")

    out = pd.DataFrame(index=df.index)
    out["remessa"] = _codigo(df[col["remessa"]])
    out["data"] = _datas(df[col["data"]])
    out["deposito"] = _texto(df[col["deposito"]]).str.upper()
    out["transportadora"] = _texto(df[col["transportadora"]]).str.replace(r"\s+", " ", regex=True).str.upper()
    out["uf"] = _texto(df[col["uf"]]).str.upper()
    out["valor"] = _numero(df[col["valor"]])
    hora_col = mapa.get(cockpit.normalizar_texto(_HORA[tipo]))
    hora = cockpit._hora_sap(df[hora_col]) if hora_col else pd.Series(pd.Timedelta(0), index=df.index)
    if tipo == "zsd042":
        out["material"] = _texto(df[col["material"]])
        out["pecas"] = _numero(df[col["pecas"]])
        momento = cockpit._data_sap(df[col["data"]]) + hora
        out = out.reset_index(drop=True)
    else:
        out["data_nf"] = _datas(df[col["data_nf"]])
        tem_hora = _texto(df[hora_col]) != "" if hora_col else False
        out["hora_nf"] = (pd.Timestamp("2000-01-01") + hora).dt.strftime("%H:%M").where(tem_hora, "")
        out["volumes"] = _numero(df[col["volumes"]])
        out["lestra"] = _codigo(df[col["lestra"]])
        momento = cockpit._data_sap(df[col["data_nf"]]) + hora
        if out["remessa"].duplicated().any():   # mais de uma nota na remessa: soma; a lestra é a que existir
            regra = {c: "first" for c in out.columns if c != "remessa"} | {"volumes": "sum", "valor": "sum", "lestra": "max"}
            out = out.groupby("remessa", sort=False, as_index=False).agg(regra)
        out = out.reset_index(drop=True)
    maior = momento.max()
    return out, (None if pd.isna(maior) else maior.to_pydatetime())


def _hora_informada(nome: str, extracao_iso) -> datetime:
    """Hora da extração: a informada (File.lastModified no navegador), senão a do nome (NVT_..._<ms>), senão agora."""
    if extracao_iso:
        dt = datetime.fromisoformat(str(extracao_iso).replace("Z", "+00:00"))
        if dt.tzinfo:
            dt = dt.astimezone(cockpit.TZ_BR).replace(tzinfo=None)
    else:
        dt = cockpit.extrair_data_exportacao(nome) or datetime.now(cockpit.TZ_BR).replace(tzinfo=None)
    return dt.replace(microsecond=0)


def preparar(conteudo: bytes, nome: str, regras: dict, extracao_iso=None) -> dict:
    """Valida e anonimiza UMA base. {"tipo", "nome", "csv", "df", "extracao", "linhas"}"""
    conteudo = bytes(conteudo)
    tipo = detectar(conteudo, nome)
    if not tipo:
        raise ValueError("Arquivo não é a ZSD042 nem a ZSD039 de Navegantes.")
    csv_txt = anonimizar(conteudo, nome, tipo, regras)
    linhas = len(cockpit._ler_tabela(csv_txt.encode("utf-8"), "base.csv"))
    df, maior = tratar(csv_txt, tipo, regras)
    ext = _hora_informada(nome, extracao_iso)
    if maior and maior > ext:
        ext = maior.replace(microsecond=0)
    ms = int(ext.replace(tzinfo=cockpit.TZ_BR).timestamp()) * 1000
    return {"tipo": tipo, "nome": f"NVT_{tipo.upper()}_{ms}.csv", "csv": csv_txt, "df": df, "extracao": ext,
            "linhas": linhas}


# ----------------------------------------------------------------------------- estado acumulado
def ler_estado(conteudo, colunas: list) -> pd.DataFrame:
    if conteudo is None or not len(bytes(conteudo)):
        return pd.DataFrame(columns=colunas)
    b = bytes(conteudo)
    if b[:2] == b"\x1f\x8b":
        b = gzip.decompress(b)
    df = pd.read_csv(io.BytesIO(b), sep=";", dtype=str, keep_default_na=False, encoding="utf-8-sig")
    df = df.reindex(columns=colunas, fill_value="")
    for c in _NUMERICAS:
        if c in df:
            df[c] = pd.to_numeric(df[c], errors="coerce").fillna(0.0)
    return df


def gravar_estado(df: pd.DataFrame) -> bytes:
    """csv.gz determinístico (mtime=0, ordem fixa)."""
    df = df.sort_values([c for c in ("remessa", "material", "data", "pecas", "valor") if c in df], kind="stable")
    txt = df.to_csv(index=False, sep=";", lineterminator="\n", float_format="%.3f")
    return gzip.compress(txt.encode("utf-8-sig"), mtime=0)


def _excluidas(regras: dict) -> set:
    return {cockpit.normalizar_texto(t) for t in regras.get("transportadoras_excluidas", [])}


def _eh_excluida(s: pd.Series, regras: dict) -> pd.Series:
    fora = _excluidas(regras)
    return s.map(lambda v: cockpit.normalizar_texto(v) in fora).astype(bool)


def _extracao(meta: dict, tipo: str):
    v = (meta.get(tipo) or {}).get("data_extracao")
    return datetime.fromisoformat(v) if v else None


def aplicar(notas: pd.DataFrame, pend: pd.DataFrame, meta: dict | None, bases: list, regras: dict):
    """Junta as bases preparadas ao estado. Devolve (notas, pendentes, meta) já com a retenção."""
    meta = {t: (meta or {}).get(t) for t in TIPOS}
    ordem = sorted(bases, key=lambda b: (b["tipo"] != "zsd039", b["extracao"]))   # notas primeiro: vencem a foto
    for b in ordem:
        iso = b["extracao"].strftime(_ISO)
        anterior = _extracao(meta, b["tipo"])
        info = {"arquivo": b["nome"], "data_extracao": iso, "linhas": b["linhas"]}
        if b["tipo"] == "zsd039":
            nova = b["df"].assign(extraido_em=iso)[COLS_NOTAS]
            junto = pd.concat([notas, nova], ignore_index=True) if len(notas) else nova.copy()
            # por remessa fica a extração mais recente (empate: a que acabou de chegar)
            notas = junto.sort_values("extraido_em", kind="stable").drop_duplicates("remessa", keep="last")
            if anterior is None or b["extracao"] >= anterior:
                meta["zsd039"] = info
        else:
            if anterior is not None and b["extracao"] < anterior:
                continue   # foto mais antiga que a guardada não substitui
            nova = b["df"].assign(extraido_em=iso, saiu_em="")[COLS_PEND]
            fica = ~(pend["remessa"].isin(set(nova["remessa"])) | pend["remessa"].isin(set(notas["remessa"]))
                     | _eh_excluida(pend["transportadora"], regras))
            sumiram = pend[fica].copy()
            sumiram.loc[sumiram["saiu_em"] == "", "saiu_em"] = iso
            pend = pd.concat([nova, sumiram], ignore_index=True) if len(sumiram) else nova.reset_index(drop=True)
            meta["zsd042"] = info | {"remessas": int(nova["remessa"].nunique())}

    datas = [d for d in (_extracao(meta, t) for t in TIPOS) if d]
    if datas:
        ref, ret = max(datas), regras["retencao"]
        corte = (ref - timedelta(days=ret["dias_notas"])).strftime("%Y-%m-%d")
        emissao = notas["data_nf"].where(notas["data_nf"] != "", notas["data"])
        notas = notas[~((notas["lestra"] != "") & (emissao != "") & (emissao < corte))]
        venc = (ref - timedelta(days=ret["dias_transicao"])).strftime(_ISO)
        saiu = pend["saiu_em"] != ""
        pend = pend[~(saiu & ((pend["saiu_em"] < venc) | pend["remessa"].isin(set(notas["remessa"]))))]
    if meta["zsd039"]:
        d = notas["data"][notas["data"] != ""]
        meta["zsd039"] = {**meta["zsd039"], "notas": int(len(notas)),
                          "periodo": {"inicio": d.min() if len(d) else None, "fim": d.max() if len(d) else None}}
    return notas.reset_index(drop=True), pend.reset_index(drop=True), meta


# ----------------------------------------------------------------------------- saídas
def _inteiro(v):
    v = round(float(v), 3)
    return int(v) if v == int(v) else v


def _linhas(df: pd.DataFrame, cols: list) -> list:
    """DataFrame -> lista de listas pronta para JSON ('' em data/hora vira null)."""
    colunas = []
    for c in cols:
        v = df[c].tolist()
        if c in ("data", "data_nf", "hora_nf"):
            v = [x or None for x in v]
        elif c in ("volumes", "pecas"):
            v = [_inteiro(x) for x in v]
        elif c == "valor":
            v = [round(float(x), 2) for x in v]
        elif c == "lestra":
            v = [None if pd.isna(x) else int(x) for x in v]
        colunas.append(v)
    return [list(r) for r in zip(*colunas)]


def montar(notas: pd.DataFrame, pend: pd.DataFrame, meta: dict, regras: dict, processado_em: str | None = None):
    """Estado -> (navegantes.json, painel_navegantes.json, versao_navegantes.json). Só depende das entradas."""
    processado_em = processado_em or datetime.now(cockpit.TZ_BR).strftime(_ISO)
    apelidos = {cockpit.normalizar_texto(k): v for k, v in (regras.get("apelidos_transportadora") or {}).items()}

    def nomear(df):
        return df.assign(transportadora=df["transportadora"].map(
            lambda v: apelidos.get(cockpit.normalizar_texto(v), v) or "(SEM TRANSPORTADORA)"))

    notas, pend = nomear(notas), nomear(pend)
    fora_n, fora_p = _eh_excluida(notas["transportadora"], regras), _eh_excluida(pend["transportadora"], regras)
    transferencias = len(set(notas["remessa"][fora_n]) | set(pend["remessa"][fora_p]))
    com_nota = set(notas["remessa"])
    foto = pend[(pend["saiu_em"] == "") & ~pend["remessa"].isin(com_nota) & ~fora_p]
    transicao = sorted(set(pend["remessa"][(pend["saiu_em"] != "") & ~pend["remessa"].isin(com_nota) & ~fora_p]))

    abertas = foto.groupby("remessa", as_index=False).agg(
        data=("data", "first"), deposito=("deposito", "first"), transportadora=("transportadora", "first"),
        uf=("uf", "first"), volumes=("pecas", "sum"), valor=("valor", "sum"))
    abertas = abertas.assign(status=0, data_nf="", hora_nf="", lestra="")
    faturadas = notas[~fora_n]
    faturadas = faturadas.assign(status=(faturadas["lestra"] != "").map({False: 1, True: 2}).astype(int))
    partes = [p for p in (abertas, faturadas) if len(p)]
    todas = pd.concat(partes, ignore_index=True) if partes else abertas
    todas = todas.sort_values(["status", "data", "remessa"], kind="stable").reset_index(drop=True)
    # lestra: inteiro anônimo sequencial no lugar do número real da DT
    numeros = {v: i + 1 for i, v in enumerate(sorted(set(todas["lestra"]) - {""}))}
    todas["lestra"] = todas["lestra"].map(numeros).astype(object)

    dic = {c: sorted(set(todas[c])) for c in ("deposito", "transportadora", "uf")}
    indexadas = todas.assign(**{c: todas[c].map({v: i for i, v in enumerate(dic[c])}) for c in dic})
    cols = ["status", "data", "data_nf", "hora_nf", "deposito", "transportadora", "uf", "volumes", "valor", "lestra"]
    cols_ab = ["remessa", "status", "data", "data_nf", "deposito", "transportadora", "uf", "volumes", "valor"]
    cols_mat = ["material", "data", "deposito", "transportadora", "uf", "pecas"]
    materiais = foto.groupby(cols_mat[:-1], as_index=False)["pecas"].sum()

    datas = {t: _extracao(meta, t) for t in TIPOS}
    avisos = [f"Falta a base {t.upper()}: os números estão incompletos." for t in TIPOS if not datas[t]]
    horas = regras["horas_defasagem"]
    if all(datas.values()) and abs(datas["zsd042"] - datas["zsd039"]) > timedelta(hours=horas):
        avisos.append(f"As extrações da ZSD042 ({datas['zsd042']:%d/%m %H:%M}) e da ZSD039 "
                      f"({datas['zsd039']:%d/%m %H:%M}) têm mais de {horas} h de diferença.")
    meta_out = {"processado_em": processado_em, "zsd042": meta.get("zsd042"), "zsd039": meta.get("zsd039")}
    status = list(regras["status"])
    dash = {"meta": meta_out, "status": status, "dic": dic,
            "linhas": {"cols": cols, "rows": _linhas(indexadas, cols)},
            "abertos": {"cols": cols_ab, "rows": _linhas(todas[todas["status"] < 2], cols_ab)},
            "materiais": {"cols": cols_mat, "rows": _linhas(materiais, cols_mat)},
            "em_transicao": {"qtd": len(transicao), "remessas": transicao},
            "excluidas": {"transferencias": transferencias}, "avisos": avisos}

    # painel da gerência: só agregados; Faturado apenas dos últimos N dias (pela data da remessa, como na aba do cockpit)
    ref = max((d for d in datas.values() if d), default=datetime.now(cockpit.TZ_BR).replace(tzinfo=None))
    dias = regras["dias_faturado_painel"]
    ini, fim = (ref - timedelta(days=dias - 1)).strftime("%Y-%m-%d"), ref.strftime("%Y-%m-%d")
    p = todas[(todas["status"] < 2) | ((todas["data"] >= ini) & (todas["data"] <= fim))]
    por_dia: dict = {}
    for (d, s), n in p.groupby(["data", "status"]).size().items():
        por_dia.setdefault(d, [0, 0, 0])[int(s)] = int(n)
    tot = [int((p["status"] == i).sum()) for i in range(3)]
    ontem = (ref - timedelta(days=1)).strftime("%Y-%m-%d")
    painel = {"meta": meta_out, "status": status, "dias_faturado": dias,
              "linhas": [{"d": d or None, "v": por_dia[d]} for d in sorted(por_dia)],
              "totais_status": tot, "total": sum(tot),
              "volumes": [_inteiro(p["volumes"][p["status"] == i].sum()) for i in range(3)],
              "valor": [round(float(p["valor"][p["status"] == i].sum()), 2) for i in range(3)],
              "depositos": list(regras["depositos"]),
              "aguardando_antigas": int(((todas["status"] == 1) & (todas["data_nf"] != "") & (todas["data_nf"] < ontem)).sum()),
              "em_transicao": len(transicao), "avisos": avisos}
    versao = {"processado_em": processado_em} | {t: (meta.get(t) or {}).get("data_extracao") for t in TIPOS}
    return dash, painel, versao


# ----------------------------------------------------------------------------- navegador
def rodar_navegador(arquivos, notas_gz, pendentes_gz, regras_json: str, meta_json: str | None = None) -> str:
    """API do worker: prévia do navegantes.json e os CSVs anonimizados a enviar. Mesmo cálculo da Action."""
    regras = json.loads(str(regras_json))
    if hasattr(arquivos, "to_py"):
        arquivos = arquivos.to_py()
    bases = [preparar(c, str(n), regras, iso) for c, n, iso in arquivos]
    meta = json.loads(str(meta_json)) if meta_json else None
    notas, pend, meta = aplicar(ler_estado(notas_gz, COLS_NOTAS), ler_estado(pendentes_gz, COLS_PEND), meta, bases, regras)
    dash = montar(notas, pend, meta, regras)[0]
    return json.dumps({"dash": dash, "envios": [{k: b[k] for k in ("tipo", "nome", "csv")} for b in bases]},
                      ensure_ascii=False, separators=(",", ":"), allow_nan=False)

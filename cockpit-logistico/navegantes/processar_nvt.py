"""
E/S de Navegantes na Action (chamado por pipeline/processar.py).

    <dados>/navegantes/entrada/NVT_ZSD0xx_<ms>.csv.gz    bases enviadas pelo painel (apagadas depois)
    <dados>/navegantes/historico/AAAA-MM-DD/HHMM__<nome>/{bruta.csv.gz, meta.json}   só a lista branca
    <dados>/publicado/navegantes_notas.csv.gz, navegantes_pendentes.csv.gz           estado acumulado
    <dados>/publicado/navegantes.json, painel_navegantes.json, versao_navegantes.json

Sem base nova e sem mudança no motor/regras nada é regravado (a Action não publica à toa).
"""
from __future__ import annotations

import gzip
import hashlib
import json
import shutil
import sys
from datetime import datetime, timedelta
from pathlib import Path

import cockpit
import navegantes

AQUI = Path(__file__).resolve().parent


def hash_motor(pasta: Path = AQUI) -> str:
    h = hashlib.sha256()
    for f in sorted(pasta.glob("*.py")) + [pasta / "regras.json"]:
        h.update(f.name.encode() + b"\0" + f.read_bytes().replace(b"\r\n", b"\n") + b"\0")
    return h.hexdigest()[:16]


def _gravar(arq: Path, conteudo: bytes):
    if not arq.exists() or arq.read_bytes() != conteudo:
        arq.parent.mkdir(parents=True, exist_ok=True)
        arq.write_bytes(conteudo)


def _json(obj) -> bytes:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def _ler(arq: Path):
    return arq.read_bytes() if arq.exists() else None


def _historico(dados: Path, base: dict):
    iso = base["extracao"].strftime("%Y-%m-%dT%H:%M:%S")
    pasta = dados / "navegantes" / "historico" / iso[:10] / f"{iso[11:13]}{iso[14:16]}__{Path(base['nome']).stem}"
    _gravar(pasta / "bruta.csv.gz", gzip.compress(base["csv"].encode("utf-8"), mtime=0))
    _gravar(pasta / "meta.json", _json({"tipo": base["tipo"], "arquivo": base["nome"], "data_extracao": iso,
                                        "linhas": base["linhas"]}))


def _retencao_brutas(dados: Path, dias: int, agora: datetime):
    """Apaga bases cruas mais antigas que `dias`, menos a última de cada tipo."""
    raiz = dados / "navegantes" / "historico"
    pastas = sorted(p for p in raiz.glob("*/*") if p.is_dir())
    ultimas = {p.name.split("_NVT_")[-1].split("_")[0]: p for p in pastas}
    corte = (agora - timedelta(days=dias)).strftime("%Y-%m-%d %H%M")
    for p in pastas:
        if f"{p.parent.name} {p.name[:4]}" < corte and p not in ultimas.values():
            shutil.rmtree(p)
            if not any(p.parent.iterdir()):
                p.parent.rmdir()


def processar(dados: Path, rejeitar=None, ler_entrada: bool = True, manter_entrada: bool = False) -> int:
    """Processa a entrada de Navegantes e publica. `rejeitar(dados, nome, erro)` registra o arquivo ruim.
    Devolve quantos arquivos foram rejeitados."""
    dados = Path(dados)
    regras = json.loads((AQUI / "regras.json").read_text("utf-8"))
    entrada = dados / "navegantes" / "entrada"
    arquivos = sorted(p for p in entrada.glob("*") if p.is_file() and not p.name.startswith(".")) if ler_entrada else []
    bases, erros = [], 0
    for arq in arquivos:
        try:
            bases.append(navegantes.preparar(arq.read_bytes(), arq.name, regras))
        except Exception as e:  # noqa: BLE001
            erros += 1
            print(f"✖ {arq.name}: {e}", file=sys.stderr)
            print(f"::warning::Arquivo de Navegantes rejeitado {arq.name}: {str(e)[:300]}")
            if rejeitar:
                rejeitar(dados, arq.name, e)
            if not manter_entrada:
                arq.unlink(missing_ok=True)   # a crua tem dados pessoais: não pode ser commitada

    pub = dados / "publicado"
    notas_arq, pend_arq = pub / "navegantes_notas.csv.gz", pub / "navegantes_pendentes.csv.gz"
    atual = None
    if (pub / "navegantes.json").exists():
        try:
            atual = json.loads((pub / "navegantes.json").read_text("utf-8"))
        except Exception:
            atual = None
    versao_motor = hash_motor()
    tem_estado = notas_arq.exists() or pend_arq.exists()
    mudou = tem_estado and (atual is None or atual["meta"].get("hash_motor") != versao_motor)
    if bases or mudou:
        meta = atual["meta"] if atual else None
        if meta is None and tem_estado:   # JSON perdido: a hora das bases vem do histórico
            meta = {}
            for m in sorted((dados / "navegantes" / "historico").glob("*/*/meta.json")):
                info = json.loads(m.read_text("utf-8"))
                meta[info.pop("tipo")] = info
        notas, pend, meta = navegantes.aplicar(
            navegantes.ler_estado(_ler(notas_arq), navegantes.COLS_NOTAS),
            navegantes.ler_estado(_ler(pend_arq), navegantes.COLS_PEND), meta, bases, regras)
        if meta.get("zsd042") and "remessas" not in meta["zsd042"]:
            meta["zsd042"]["remessas"] = int(pend["remessa"][pend["saiu_em"] == ""].nunique())
        dash, painel, versao = navegantes.montar(notas, pend, meta, regras)
        # nada mudou além do relógio: mantém o horário anterior (arquivos idênticos, nada a publicar)
        if atual:
            antes = atual["meta"].get("processado_em")
            igual = dict(dash, meta=dict(dash["meta"], processado_em=antes, hash_motor=versao_motor))
            if json.loads(_json(igual)) == atual:
                dash["meta"]["processado_em"] = versao["processado_em"] = antes   # painel divide o mesmo meta
        painel["meta"] = dict(dash["meta"])
        dash["meta"]["hash_motor"] = versao_motor
        for base in bases:
            _historico(dados, base)
        _gravar(notas_arq, navegantes.gravar_estado(notas))
        _gravar(pend_arq, navegantes.gravar_estado(pend))
        _gravar(pub / "navegantes.json", _json(dash))
        _gravar(pub / "painel_navegantes.json", _json(painel))
        _gravar(pub / "versao_navegantes.json", _json(versao))
        for b in bases:
            print(f"✔ {b['nome']}: Navegantes {b['tipo'].upper()}, {b['linhas']} linhas "
                  f"(extração {b['extracao']:%Y-%m-%d %H:%M})")
    if not manter_entrada:
        for arq in arquivos:
            arq.unlink(missing_ok=True)
    _retencao_brutas(dados, regras["retencao"]["dias_brutas"], datetime.now(cockpit.TZ_BR).replace(tzinfo=None))
    return erros

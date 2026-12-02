/* Executa pipeline/cockpit.py (pandas) dentro do navegador via Pyodide. */
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";
let pronto = null;

async function iniciar() {
  importScripts(PYODIDE + "pyodide.js");
  const py = await loadPyodide({ indexURL: PYODIDE });
  await py.loadPackage(["numpy", "pandas", "python-dateutil", "pytz"]);
  const [codigo, regras] = await Promise.all([
    fetch("../py/cockpit.py", { cache: "no-store" }).then((r) => r.text()),
    fetch("../py/regras.json", { cache: "no-store" }).then((r) => r.text()),
  ]);
  py.FS.writeFile("/home/pyodide/cockpit.py", codigo);
  py.FS.writeFile("/home/pyodide/regras.json", regras);
  await py.runPythonAsync(`
import sys, json, re
sys.path.insert(0, "/home/pyodide")
import cockpit
REGRAS = json.load(open("/home/pyodide/regras.json", encoding="utf-8"))

def _default(o):
    import numpy as np
    if isinstance(o, np.integer): return int(o)
    if isinstance(o, np.floating): return None if np.isnan(o) else float(o)
    if hasattr(o, "isoformat"): return o.isoformat()
    return str(o)

def _json(obj):
    txt = json.dumps(obj, ensure_ascii=False, default=_default)
    return re.sub(r"(?<=[,\\[:])-?(?:NaN|Infinity)(?=[,\\]}])", "null", txt)

def detectar(dados, nome):
    return cockpit.detectar_tipo(bytes(dados), nome)

def rodar(dados, nome, ant=None, ext_ant=None, cub_json=None):
    anterior, ext = None, None
    if ant is not None and ext_ant:
        try:
            from datetime import datetime
            anterior, ext = cockpit.ler_tratada(bytes(ant)), datetime.fromisoformat(str(ext_ant))
        except Exception:
            anterior, ext = None, None  # sem comparativo, mas a importação segue
    base, dash = cockpit.processar(bytes(dados), nome, REGRAS, anterior=anterior, ext_anterior=ext)
    txt = _json(dash)
    csv = base.to_csv(index=False, sep=";", date_format="%d/%m/%Y %H:%M:%S")
    anon, nome_anon = cockpit.anonimizar_bruta(
        bytes(dados), nome, manter_transportadoras=set(REGRAS.get("transportadoras_excluidas", [])))
    cub = None
    if cub_json:  # já há uma cubagem na tela: refaz o cruzamento com esta base principal
        try:
            cub = _json(cockpit.recruzar_cubagem(json.loads(str(cub_json)), dash, REGRAS))
        except Exception:
            cub = None
    return txt, csv, anon, nome_anon, cub

def rodar_cubagem(dados, nome, dash_json=None):
    dash = json.loads(str(dash_json)) if dash_json else None
    cub, res = cockpit.processar_cubagem(bytes(dados), nome, REGRAS, dash)
    anon, nome_anon = cockpit.anonimizar_cubagem(
        bytes(dados), nome, REGRAS.get("cubagem", {}).get("colunas_a_esvaziar", ["Destinatário"]))
    return _json(res), anon, nome_anon
`);
  return py;
}

// Base publicada no site (para o comparativo "o que mudou"). Falha = sem comparativo.
async function basePublicada() {
  try {
    const [meta, csv] = await Promise.all([
      fetch("../data/dashboard.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("../data/base_tratada.csv.gz", { cache: "no-store" }).then((r) => (r.ok ? r.arrayBuffer() : null)),
    ]);
    if (!meta || !csv) return null;
    return { ext: meta.meta.data_extracao, buf: new Uint8Array(csv) };
  } catch { return null; }
}

self.onmessage = async (e) => {
  const t0 = performance.now();
  try {
    self.postMessage({ tipo: "passo", i: 0 });
    pronto ??= iniciar();
    const [py, pub] = await Promise.all([pronto, basePublicada()]);
    self.postMessage({ tipo: "passo", i: 1 });
    const dados = py.toPy(new Uint8Array(e.data.buf));
    self.postMessage({ tipo: "passo", i: 2 });
    const tipo = String(py.globals.get("detectar")(dados, e.data.nome));
    const bytesDe = (p) => {
      const a = p instanceof Uint8Array ? p.slice() : new Uint8Array(p && p.toJs ? p.toJs() : p);
      if (p && p.destroy) p.destroy();
      return a;
    };
    if (tipo === "cubagem") {
      // exportação "Acompanhamento Saída por Nota Fiscal": cruza com a base principal que está na tela
      const res = py.globals.get("rodar_cubagem")(dados, e.data.nome, e.data.dash || null);
      self.postMessage({ tipo: "passo", i: 3 });
      const [cub, anonPy, nomeAnon] = res.toJs();
      const anon = bytesDe(anonPy);
      res.destroy(); dados.destroy();
      self.postMessage({ tipo: "ok", kind: "cubagem", cub, anon, nomeAnon: String(nomeAnon || e.data.nome),
                         segundos: (performance.now() - t0) / 1000 });
      return;
    }
    const ant = pub ? py.toPy(pub.buf) : null;
    const res = py.globals.get("rodar")(dados, e.data.nome, ant, pub ? pub.ext : null, e.data.cub || null);
    if (ant) ant.destroy();
    self.postMessage({ tipo: "passo", i: 3 });
    const [dash, csv, anonPy, nomeAnon, cub] = res.toJs();
    // base crua com a coluna Destinatário em branco (é a que vai para o GitHub)
    const anon = bytesDe(anonPy);
    res.destroy(); dados.destroy();
    self.postMessage({ tipo: "ok", kind: "base", dash, csv: "﻿" + csv, anon, nomeAnon: String(nomeAnon || e.data.nome),
                       cub: cub || null, segundos: (performance.now() - t0) / 1000 });
  } catch (err) {
    const msg = String(err.message || err);
    const util = msg.split("\n").filter((l) => l.trim()).pop();
    self.postMessage({ tipo: "erro", msg: util || msg });
  }
};

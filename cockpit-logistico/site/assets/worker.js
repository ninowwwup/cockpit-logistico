/* Executa pipeline/cockpit.py (pandas) dentro do navegador via Pyodide. */
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";
let pronto = null;

// Promessa rejeitada nunca fica em cache: se o CDN falhar uma vez, a próxima importação tenta de novo.
function garantePronto() {
  if (!pronto) pronto = iniciar().catch((e) => { pronto = null; throw e; });
  return pronto;
}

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

def validar(dados, nome, esperado):
    return list(cockpit.validar_tipo(bytes(dados), nome, esperado))

def rodar(dados, nome, ant=None, ext_ant=None, cub_json=None, sap_json=None):
    anterior, ext = None, None
    if ant is not None and ext_ant:
        try:
            from datetime import datetime
            anterior, ext = cockpit.ler_tratada(bytes(ant)), datetime.fromisoformat(str(ext_ant))
        except Exception:
            anterior, ext = None, None  # sem comparativo, mas a importação segue
    base, dash = cockpit.processar(bytes(dados), nome, REGRAS, anterior=anterior, ext_anterior=ext)
    txt = _json(dash)
    # base tratada local: a mesma que o pipeline publica (sem a coluna Destinatário)
    csv = cockpit.base_para_publicar(base, REGRAS).to_csv(index=False, sep=";", date_format="%d/%m/%Y %H:%M:%S")
    # ÚNICA anonimização (a mesma do pipeline, mesmos argumentos): lista branca de colunas + (CLIENTE)
    anon, nome_anon = cockpit.anonimizar(bytes(dados), nome, REGRAS, "base")
    cub = None
    if cub_json:  # já há uma cubagem na tela: refaz o cruzamento com esta base principal
        try:
            cub = _json(cockpit.recruzar_cubagem(json.loads(str(cub_json)), dash, REGRAS))
        except Exception:
            cub = None
    sap = None
    if sap_json:  # já há ZSD042/VL06O na tela: refaz pendências e transferências com esta base do WMS
        try:
            sap = _json(cockpit.recruzar_sap(json.loads(str(sap_json)), cockpit.wms_para_sap(dash, base), REGRAS))
        except Exception:
            sap = None
    return txt, csv, anon, nome_anon, cub, sap

def rodar_sap(dados, nome, dash_json=None, tratada=None, sap_json=None):
    # tratada = base tratada do WMS (para saber o que já está no WMS); dash = meta + transferências
    dash = json.loads(str(dash_json)) if dash_json else None
    base = None
    if dash is not None and tratada is not None:
        try:
            base = cockpit.ler_tratada(bytes(tratada))
        except Exception:
            base = None
    ant = json.loads(str(sap_json)) if sap_json else None
    tipo, _tratada, sap = cockpit.processar_sap(bytes(dados), nome, REGRAS, cockpit.wms_para_sap(dash, base), ant)
    anon, nome_anon = cockpit.anonimizar(bytes(dados), nome, REGRAS, tipo)
    return tipo, _json(sap), anon, nome_anon

def rodar_cubagem(dados, nome, dash_json=None):
    dash = json.loads(str(dash_json)) if dash_json else None
    cub, res = cockpit.processar_cubagem(bytes(dados), nome, REGRAS, dash)
    anon, nome_anon = cockpit.anonimizar(bytes(dados), nome, REGRAS, "cubagem")
    return _json(res), anon, nome_anon
`);
  return py;
}

// .xlsx precisa do openpyxl (pandas.read_excel): carregado sob demanda via micropip, só quando o arquivo é Excel
let openpyxlPronto = null;
function garanteOpenpyxl(py) {
  if (!openpyxlPronto) {
    openpyxlPronto = (async () => {
      try { await py.loadPackage("micropip"); await py.pyimport("micropip").install("openpyxl"); }
      catch (e) { await py.loadPackage("openpyxl"); }   // plano B: o pacote que já vem no Pyodide
    })().catch((e) => { openpyxlPronto = null; throw e; });
  }
  return openpyxlPronto;
}

// Base publicada no site (para o comparativo "o que mudou"). Falha = sem comparativo.
async function basePublicada() {
  try {
    const [meta, csv] = await Promise.all([
      fetch(`../data/dashboard.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch(`../data/base_tratada.csv.gz?t=${Date.now()}`, { cache: "no-store" }).then((r) => (r.ok ? r.arrayBuffer() : null)),
    ]);
    if (!meta || !csv) return null;
    return { ext: meta.meta.data_extracao, buf: new Uint8Array(csv) };
  } catch { return null; }
}

const NOMES = { base: "Acompanhamento Geral (WMS)", cubagem: "Cubagem (WMS)", sap_zsd042: "ZSD042 (SAP)", sap_vl06o: "VL06O (SAP)" };
const PASSOS = ["carregar o motor Python", "abrir o arquivo", "ler e aplicar as regras de tratamento", "montar as visões"];
// mensagem curta, sem caminhos de arquivo nem rastreio do Python
const limpa = (m) => String(m).replace(/[A-Za-z]:[\\/][^\s'"]+/g, "<arquivo>").replace(/\/(?:home|tmp|lib|usr)\/[^\s'"]+/g, "<arquivo>").replace(/File "[^"]*", line \d+,?/g, "").trim();

self.onmessage = async (e) => {
  const t0 = performance.now();
  let passo = 0, base = NOMES[e.data.esperado] || "base";
  try {
    self.postMessage({ tipo: "passo", i: 0 });
    const [py, pub] = await Promise.all([garantePronto(), basePublicada()]);
    self.postMessage({ tipo: "passo", i: (passo = 1) });
    const cab = new Uint8Array(e.data.buf, 0, 2);
    if (/\.xlsx?$/i.test(e.data.nome) || (cab[0] === 0x50 && cab[1] === 0x4b)) await garanteOpenpyxl(py);
    const dados = py.toPy(new Uint8Array(e.data.buf));
    self.postMessage({ tipo: "passo", i: (passo = 2) });
    const tipo = String(py.globals.get("detectar")(dados, e.data.nome));
    if (e.data.acao === "detectar") { dados.destroy(); self.postMessage({ tipo: "detectado", det: tipo }); return; }
    if (e.data.esperado) {
      const v = py.globals.get("validar")(dados, e.data.nome, e.data.esperado).toJs();
      if (v[1]) { dados.destroy(); self.postMessage({ tipo: "invalido", msg: String(v[1]) }); return; }
    }
    base = NOMES[tipo] || base;
    const bytesDe = (p) => {
      const a = p instanceof Uint8Array ? p.slice() : new Uint8Array(p && p.toJs ? p.toJs() : p);
      if (p && p.destroy) p.destroy();
      return a;
    };
    if (tipo === "sap_zsd042" || tipo === "sap_vl06o") {
      // ZSD042 / VL06O: cruza com a base do WMS na tela (tratada local ou, senão, a publicada)
      const dash = e.data.dash || null;
      let tr = null;
      if (dash) tr = e.data.tratada ? py.toPy(new TextEncoder().encode(e.data.tratada)) : (pub ? py.toPy(pub.buf) : null);
      const res = py.globals.get("rodar_sap")(dados, e.data.nome, dash, tr, e.data.sap || null);
      self.postMessage({ tipo: "passo", i: (passo = 3) });
      const [tp, sap, anonPy, nomeAnon] = res.toJs();
      const anon = bytesDe(anonPy);
      res.destroy(); dados.destroy(); if (tr) tr.destroy();
      self.postMessage({ tipo: "ok", kind: "sap", tipo_sap: String(tp), sap, anon, nomeAnon: String(nomeAnon || e.data.nome),
                         segundos: (performance.now() - t0) / 1000 });
      return;
    }
    if (tipo === "cubagem") {
      // exportação "Acompanhamento Saída por Nota Fiscal": cruza com a base principal que está na tela
      const res = py.globals.get("rodar_cubagem")(dados, e.data.nome, e.data.dash || null);
      self.postMessage({ tipo: "passo", i: (passo = 3) });
      const [cub, anonPy, nomeAnon] = res.toJs();
      const anon = bytesDe(anonPy);
      res.destroy(); dados.destroy();
      self.postMessage({ tipo: "ok", kind: "cubagem", cub, anon, nomeAnon: String(nomeAnon || e.data.nome),
                         segundos: (performance.now() - t0) / 1000 });
      return;
    }
    const ant = pub ? py.toPy(pub.buf) : null;
    const res = py.globals.get("rodar")(dados, e.data.nome, ant, pub ? pub.ext : null, e.data.cub || null, e.data.sap || null);
    if (ant) ant.destroy();
    self.postMessage({ tipo: "passo", i: (passo = 3) });
    const [dash, csv, anonPy, nomeAnon, cub, sap] = res.toJs();
    // base crua com a coluna Destinatário em branco (é a que vai para o GitHub)
    const anon = bytesDe(anonPy);
    res.destroy(); dados.destroy();
    self.postMessage({ tipo: "ok", kind: "base", dash, csv: "﻿" + csv, anon, nomeAnon: String(nomeAnon || e.data.nome),
                       cub: cub || null, sap: sap || null, segundos: (performance.now() - t0) / 1000 });
  } catch (err) {
    const msg = String(err.message || err);
    const util = limpa(msg.split("\n").filter((l) => l.trim()).pop() || msg);
    self.postMessage({ tipo: "erro", base, passo: PASSOS[passo], msg: util });
  }
};

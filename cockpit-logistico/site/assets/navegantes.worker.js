/* Bases SAP de Navegantes (ZSD042 e ZSD039): roda py/navegantes.py no navegador via Pyodide. */
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";
let pronto = null;

// Promessa rejeitada nunca fica em cache: a próxima importação tenta de novo.
function garantePronto() {
  if (!pronto) pronto = iniciar().catch((e) => { pronto = null; throw e; });
  return pronto;
}

async function texto(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`Não foi possível baixar o motor de Navegantes (${r.status}).`);
  return r.text();
}

async function iniciar() {
  importScripts(PYODIDE + "pyodide.js");
  const py = await loadPyodide({ indexURL: PYODIDE });
  await py.loadPackage(["numpy", "pandas", "python-dateutil", "pytz"]);
  const [cockpit, nvt, regras] = await Promise.all([texto("../py/cockpit.py"), texto("../py/navegantes.py"), texto("../py/navegantes.json")]);
  py.FS.writeFile("/home/pyodide/cockpit.py", cockpit);
  py.FS.writeFile("/home/pyodide/navegantes.py", nvt);
  py.FS.writeFile("/home/pyodide/navegantes.json", regras);
  await py.runPythonAsync(`
import sys, json
sys.path.insert(0, "/home/pyodide")
import navegantes

def rodar_nvt(arquivos, notas, pendentes, meta):
    ultimos = {}
    for i, a in enumerate(arquivos):
        conteudo, nome = bytes(a[0]), str(a[1])
        tipo = navegantes.detectar(conteudo, nome)
        if not tipo:
            raise ValueError(f"{nome}: não reconhecida como ZSD042 ou ZSD039.")
        ultimos[tipo] = (i, (conteudo, nome, str(a[2])))
    regras = open("/home/pyodide/navegantes.json", encoding="utf-8").read()
    res = navegantes.rodar_navegador([v[1] for v in ultimos.values()],
                                     None if notas is None else bytes(notas),
                                     None if pendentes is None else bytes(pendentes), regras, meta)
    return json.dumps({"tipos": {t: v[0] for t, v in ultimos.items()}, "res": res})
`);
  return py;
}

// .xlsx precisa do openpyxl: carregado sob demanda
let openpyxlPronto = null;
function garanteOpenpyxl(py) {
  if (!openpyxlPronto) {
    openpyxlPronto = (async () => {
      try { await py.loadPackage("micropip"); await py.pyimport("micropip").install("openpyxl"); }
      catch (e) { await py.loadPackage("openpyxl"); }
    })().catch((e) => { openpyxlPronto = null; throw e; });
  }
  return openpyxlPronto;
}

// arquivo publicado; 404 (ainda não existe) = null. Outra falha interrompe, para não perder o histórico publicado.
async function publicado(nome, como) {
  const r = await fetch(`../data/${nome}?t=${Date.now()}`, { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Não foi possível ler a base publicada (${r.status}).`);
  return como === "json" ? r.json() : new Uint8Array(await r.arrayBuffer());
}

const PASSOS = ["carregar o motor Python", "abrir o arquivo", "ler e aplicar as regras de tratamento", "montar as visões"];
// mensagem curta, sem caminhos de arquivo nem rastreio do Python
const limpa = (m) => String(m).replace(/[A-Za-z]:[\\/][^\s'"]+/g, "<arquivo>").replace(/\/(?:home|tmp|lib|usr)\/[^\s'"]+/g, "<arquivo>")
  .replace(/File "[^"]*", line \d+,?/g, "").replace(/^\s*(?:[\w.]+\.)?ValueError:\s*/, "").trim();

self.onmessage = async (e) => {
  let passo = 0;
  try {
    self.postMessage({ tipo: "passo", i: 0 });
    const py = await garantePronto();
    self.postMessage({ tipo: "passo", i: (passo = 1) });
    const [notas, pendentes, pub] = await Promise.all([
      publicado("navegantes_notas.csv.gz"), publicado("navegantes_pendentes.csv.gz"), publicado("navegantes.json", "json"),
    ]);
    const arquivos = e.data.arquivos.map((a) => [new Uint8Array(a.buf), a.nome, a.extracao]);
    if (arquivos.some(([b, nome]) => /\.xlsx?$/i.test(nome) || (b[0] === 0x50 && b[1] === 0x4b))) await garanteOpenpyxl(py);
    self.postMessage({ tipo: "passo", i: (passo = 2) });
    const args = [py.toPy(arquivos), notas && py.toPy(notas), pendentes && py.toPy(pendentes)];
    const saida = JSON.parse(py.globals.get("rodar_nvt")(...args, pub ? JSON.stringify(pub.meta) : null));
    args.forEach((a) => a && a.destroy());
    self.postMessage({ tipo: "passo", i: (passo = 3) });
    const res = JSON.parse(saida.res);
    self.postMessage({ tipo: "ok", tipos: saida.tipos, dash: res.dash, envios: res.envios });
  } catch (err) {
    const msg = String(err.message || err);
    self.postMessage({ tipo: "erro", passo: PASSOS[passo], msg: limpa(msg.split("\n").filter((l) => l.trim()).pop() || msg) });
  }
};

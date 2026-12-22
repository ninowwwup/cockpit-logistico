/* Cockpit Logístico — área "Navegantes" (CD B127): visão, importação local e bases a publicar.
   Lê data/navegantes.json só quando a aba é aberta. Nada aqui usa os filtros nem a base de MG. */
(function () {
"use strict";

const P = CockpitPivot;
const { esc, fmt, fmtDiaCurto, fmtDataHora } = P;
const $ = (s) => document.querySelector(s);
const STATUS = ["1. Em Operação", "2. Aguardando Lestra", "3. Faturado"];
const NOMES = ["Em Operação", "Aguardando Lestra", "Faturado"];
const GRUPOS = { data: "Data", deposito: "Depósito", transportadora: "Transportadora", uf: "UF" };
const MEDIDAS = { remessas: "Remessas", volumes: "Volumes", valor: "R$" };
const POR_PAGINA = 50;
const PASTA = "cockpit-logistico/data/navegantes/entrada/";
const nf1 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const dataBR = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "");
const diaN = (d) => Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`) / 86400000;
const isoDia = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
const soma = (a, f) => a.reduce((t, x) => t + (+f(x) || 0), 0);
const objs = (t) => (t ? t.rows.map((r) => Object.fromEntries(t.cols.map((c, i) => [c, r[i]]))) : []);
const FILTROS = () => ({ periodo: "7", de: "", ate: "", status: "", deposito: "", transportadora: "", uf: "", manter: true });

const N = {
  dash: undefined,        // undefined = ainda não buscado; null = sem base
  pend: {},               // importações ainda não publicadas: { zsd042|zsd039: { arquivo, extracao, csv } }
  vista: null,            // processado_em da versão publicada já vista
  f: FILTROS(), medida: "remessas", grupo: "data",
  busca: "", ord: "data", dir: 1, pag: 0, cel: null,   // cel = { status, chave } escolhida na dinâmica
  linhas: [], abertos: [], materiais: [], lista: [],
};
let app = {}, worker = null, ocupado = false, carregando = false, montado = false;

// dias úteis (seg a sex) entre a remessa (exclusive) e a nota (inclusive)
function diasUteis(de, ate) {
  let n = 0;
  for (let d = diaN(de) + 1, fim = diaN(ate); d <= fim; d++) { const s = new Date(d * 86400000).getUTCDay(); if (s % 6) n++; }
  return n;
}
function mediana(a) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
// data e hora do arquivo em horário de Brasília, sem fuso
function isoLocal(ms) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(ms)).replace(" ", "T");
}

// ------------------------------------------------------------ dados
function prepara(dash) {
  N.dash = dash;
  N.cel = null; N.pag = 0;
  if (!dash) return;
  const dic = dash.dic || {};
  N.linhas = objs(dash.linhas).map((r) => ({ ...r, deposito: dic.deposito[r.deposito] || "", transportadora: dic.transportadora[r.transportadora] || "", uf: dic.uf[r.uf] || "" }));
  N.abertos = objs(dash.abertos);
  N.materiais = objs(dash.materiais).map((m) => ({ ...m, status: 0 }));
}
async function busca(nome) {
  const r = await fetch(`data/${nome}?t=${Date.now()}`, { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const versao = () => busca("versao_navegantes.json").catch(() => null);
const temLocal = () => Object.keys(N.pend).length > 0;

async function carrega() {
  if (carregando) return;
  carregando = true;
  try {
    const [d, v] = await Promise.all([busca("navegantes.json"), versao()]);
    if (temLocal()) return;                          // uma prévia local chegou antes: não sobrescreve
    N.vista = v ? v.processado_em : d ? d.meta.processado_em : null;
    prepara(d);
  } catch {
    if (N.dash === undefined) { prepara(null); app.toast("Não foi possível carregar Navegantes agora."); }
  } finally { carregando = false; render(); }
}

async function checaVersao() {
  if (document.hidden || !app.ativa() || N.dash === undefined) return;
  const v = await versao();
  if (!v || v.processado_em === N.vista) return;
  if (!temLocal()) return carrega();
  N.vista = v.processado_em;
  app.toast("Nova base de Navegantes publicada.", { rot: "Atualizar", fn: () => {
    if (confirm("Há uma base importada que ainda não foi publicada. Atualizar vai descartá-la. Atualizar mesmo assim?")) { descarta(); app.aoMudar(); }
  } });
}

function descarta() {
  if (!temLocal() && N.dash === undefined) return;
  N.pend = {}; N.dash = undefined;
  if (app.ativa()) render();
}

// ------------------------------------------------------------ filtros
const ref = () => {
  const m = N.dash.meta;
  return [m.zsd042 && m.zsd042.data_extracao, m.zsd039 && m.zsd039.data_extracao].filter(Boolean).sort().pop() || m.processado_em;
};
function periodo() {
  const hoje = ref().slice(0, 10), f = N.f;
  if (f.periodo === "7") return [isoDia(diaN(hoje) - 6), hoje];
  if (f.periodo === "mes") return [`${hoje.slice(0, 8)}01`, hoje];
  if (f.periodo === "custom") return [f.de || "0000", f.ate || "9999"];
  return ["0000", "9999"];
}
function filtrados(arr) {
  const f = N.f, [ini, fim] = periodo();
  return arr.filter((r) => ((r.data >= ini && r.data <= fim) || (f.manter && r.status < 2)) &&
    (f.status === "" || r.status === +f.status) && (!f.deposito || r.deposito === f.deposito) &&
    (!f.transportadora || r.transportadora === f.transportadora) && (!f.uf || r.uf === f.uf));
}

// ------------------------------------------------------------ montagem
const sel = (id, rot, html = "") => `<label class="sel"><span>${rot}</span><select id="${id}">${html}</select></label>`;
const cartao = (tit, id, sub = "", cls = "") => `<article class="cartao ${cls}"><header><h2>${tit}</h2>${sub ? `<p>${sub}</p>` : ""}</header><div id="${id}"></div></article>`;

function monta() {
  if (montado) return;
  montado = true;
  $("#aba-navegantes").innerHTML = `
    <div class="acomp-topo">
      <div><strong class="nv-tit">CD Navegantes · B127</strong><p class="nota" id="nv-horas" aria-live="polite"></p></div>
      <button type="button" class="btn so-desktop" id="nv-importar">Importar bases Navegantes</button>
      <input type="file" id="nv-arquivo" accept=".xlsx,.csv,.gz" multiple hidden>
    </div>
    <div class="cub-nota nv-avisos" id="nv-avisos"></div>
    <div class="cartao vazio" id="nv-vazio">Carregando…</div>
    <div class="nv-corpo" id="nv-corpo" hidden>
      <div class="nv-filtros" role="group" aria-label="Filtros de Navegantes">
        ${sel("nv-periodo", "Período", `<option value="7">7 dias</option><option value="mes">Mês atual</option><option value="tudo">Tudo</option><option value="custom">Personalizado</option>`)}
        <span class="nv-datas" id="nv-datas" hidden><input type="date" id="nv-de" aria-label="De"><input type="date" id="nv-ate" aria-label="Até"></span>
        ${sel("nv-status", "Status")}${sel("nv-deposito", "Depósito")}${sel("nv-transportadora", "Transportadora")}${sel("nv-uf", "UF")}
        <label class="nv-check"><input type="checkbox" id="nv-manter" checked> Manter em aberto fora do período</label>
        <button type="button" class="btn" id="nv-limpar">Limpar</button>
      </div>
      <div class="kpis nv-kpis" id="nv-kpis"></div>
      <div class="nv-filtros">
        <div class="seg" id="nv-medida" role="group" aria-label="Medida">${Object.entries(MEDIDAS).map(([k, v]) => `<button type="button" data-m="${k}">${v}</button>`).join("")}</div>
        ${sel("nv-grupo", "Agrupar por", Object.entries(GRUPOS).map(([k, v]) => `<option value="${k}">${v}</option>`).join(""))}
      </div>
      <div id="nv-pivot"></div>
      <p class="nota" id="nv-nota"></p>
      <div class="grade">
        ${cartao("Aguardando lestra por idade", "nv-idade", "Dias corridos desde a nota")}
        ${cartao("Lestras", "nv-lestras", "Remessas faturadas")}
        ${cartao("Por transportadora", "nv-transp", "", "largo")}
        ${cartao("Por UF", "nv-ufs")}
        ${cartao("Materiais em operação", "nv-materiais", "15 maiores em peças")}
        ${cartao("Notas por dia", "nv-dias")}
        ${cartao("Notas por hora", "nv-horas-nf")}
        <article class="cartao largo" id="nv-abertos-cartao">
          <header class="com-ctrl">
            <div><h2>Remessas em aberto</h2><p id="nv-abertos-sub"></p></div>
            <div class="ped-ctrl">
              <button type="button" class="btn" id="nv-cel" hidden></button>
              <input type="search" id="nv-busca" placeholder="Buscar remessa, transportadora, UF…" aria-label="Buscar remessa">
              <button type="button" class="btn so-desktop" id="nv-csv">Exportar CSV</button>
            </div>
          </header>
          <div id="nv-abertos"></div>
        </article>
      </div>
    </div>`;
  eventos();
}

function eventos() {
  $("#nv-importar").onclick = () => $("#nv-arquivo").click();
  $("#nv-arquivo").onchange = (e) => { importar([...e.target.files]); e.target.value = ""; };
  const muda = () => { N.cel = null; N.pag = 0; render(); };
  for (const k of ["periodo", "de", "ate", "status", "deposito", "transportadora", "uf"]) $(`#nv-${k}`).onchange = (e) => { N.f[k] = e.target.value; muda(); };
  $("#nv-manter").onchange = (e) => { N.f.manter = e.target.checked; muda(); };
  $("#nv-limpar").onclick = () => { N.f = FILTROS(); N.busca = ""; $("#nv-busca").value = ""; muda(); };
  $("#nv-medida").onclick = (e) => { const b = e.target.closest("button[data-m]"); if (b) { N.medida = b.dataset.m; render(); } };
  $("#nv-grupo").onchange = (e) => { N.grupo = e.target.value; muda(); };
  let t;
  $("#nv-busca").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { N.busca = e.target.value; N.pag = 0; abertos(); }, 180); };
  $("#nv-cel").onclick = () => { N.cel = null; N.pag = 0; abertos(); };
  $("#nv-csv").onclick = exporta;
  const abreCel = (e) => {
    const td = e.target.closest("td[data-st]");
    if (!td) return;
    N.cel = { status: +td.dataset.st, chave: td.parentElement.dataset.chave ?? null };
    N.pag = 0; abertos();
    $("#nv-abertos-cartao").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  $("#nv-pivot").onclick = abreCel;
  $("#nv-pivot").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abreCel(e); } };
  const tabela = $("#nv-abertos");
  tabela.onclick = (e) => {
    const th = e.target.closest("button[data-ord]"), pg = e.target.closest("button[data-pg]");
    if (th) { N.dir = N.ord === th.dataset.ord ? -N.dir : 1; N.ord = th.dataset.ord; N.pag = 0; abertos(); tabela.querySelector(`[data-ord="${N.ord}"]`).focus(); }
    if (pg) { N.pag += +pg.dataset.pg; abertos(); }
  };
}

// ------------------------------------------------------------ desenho
function render() {
  if (!app.ativa || !app.ativa()) return;
  monta();
  if (N.dash === undefined) { $("#nv-vazio").hidden = false; $("#nv-vazio").textContent = "Carregando…"; $("#nv-corpo").hidden = true; carrega(); return; }
  const d = N.dash;
  $("#nv-vazio").hidden = !!d; $("#nv-corpo").hidden = !d;
  if (!d) { $("#nv-vazio").textContent = "Nenhuma base de Navegantes importada."; $("#nv-horas").textContent = ""; $("#nv-avisos").innerHTML = ""; return; }
  const hora = (b) => (b ? fmtDataHora(b.data_extracao) : "–");
  $("#nv-horas").textContent = `ZSD042 ${hora(d.meta.zsd042)} · ZSD039 ${hora(d.meta.zsd039)}${temLocal() ? " · prévia local, não publicada" : ""}`;
  $("#nv-avisos").innerHTML = (d.avisos || []).map((a) => `<div class="aviso">${esc(a)}</div>`).join("");

  opcoes("status", NOMES.map((n, i) => [String(i), n]));
  for (const k of ["deposito", "transportadora", "uf"]) opcoes(k, [...d.dic[k]].filter(Boolean).sort().map((v) => [v, v]));
  $("#nv-periodo").value = N.f.periodo;
  $("#nv-datas").hidden = N.f.periodo !== "custom";
  $("#nv-de").value = N.f.de; $("#nv-ate").value = N.f.ate;
  $("#nv-manter").checked = N.f.manter;
  $("#nv-grupo").value = N.grupo;
  $("#nv-medida").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.m === N.medida)));

  const rows = filtrados(N.linhas);
  cartoes(rows);
  dinamica(rows);
  paineis(rows);
  const notas = ["Volumes: peças em Em Operação; volumes da nota nos demais."];
  const trans = (d.em_transicao && d.em_transicao.qtd) || 0, transf = (d.excluidas && d.excluidas.transferencias) || 0;
  if (trans) notas.push(`Fora dos totais: ${fmt(trans)} em transição.`);
  if (transf) notas.push(`Fora dos totais: ${fmt(transf)} transferência${transf > 1 ? "s" : ""}.`);
  $("#nv-nota").textContent = notas.join(" ");
  abertos();
}

function opcoes(k, pares) {
  if (N.f[k] && !pares.some(([v]) => v === N.f[k])) N.f[k] = "";
  $(`#nv-${k}`).innerHTML = `<option value="">Todos</option>` + pares.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
  $(`#nv-${k}`).value = N.f[k];
}

function cartoes(rows) {
  const hoje = diaN(ref());
  const card = (rot, valor, det, hero) => `<div class="kpi${hero ? " hero" : ""}"><div class="rotulo">${rot}</div><div class="valor">${valor}</div><div class="det">${det}</div></div>`;
  const porStatus = NOMES.map((n, i) => {
    const g = rows.filter((r) => r.status === i);
    return card(n, fmt(g.length), `${fmt(soma(g, (r) => r.volumes))} ${i ? "volumes" : "peças"} · ${brl.format(soma(g, (r) => r.valor))}`, i === 0);
  });
  const velhas = rows.filter((r) => r.status < 2 && hoje - diaN(r.data) > 1).length;
  const prazos = rows.filter((r) => r.data_nf).map((r) => diasUteis(r.data, r.data_nf));
  $("#nv-kpis").innerHTML = porStatus.join("") +
    card("Mais de 1 dia em aberto", fmt(velhas), "desde a data da remessa") +
    card("Prazo remessa → nota", prazos.length ? `${nf1.format(soma(prazos, (x) => x) / prazos.length)} d.u.` : "–",
      prazos.length ? `${nf1.format((100 * prazos.filter((x) => x <= 1).length) / prazos.length)}% até 1 dia útil` : "sem notas");
}

function dinamica(rows) {
  const g = N.grupo, m = new Map();
  const peso = (r) => (N.medida === "remessas" ? 1 : +r[N.medida] || 0);
  for (const r of rows) {
    const k = r[g] || "(sem informação)";
    if (!m.has(k)) m.set(k, [0, 0, 0]);
    m.get(k)[r.status] += peso(r);
  }
  const total = (v) => v[0] + v[1] + v[2];
  const linhas = [...m].map(([d, v]) => ({ d, v }))
    .sort((a, b) => (g === "data" ? a.d.localeCompare(b.d) : total(b.v) - total(a.v)));
  const totCol = [0, 1, 2].map((i) => soma(linhas, (l) => l.v[i]));
  const f = N.medida === "valor" ? (v) => brl.format(v) : fmt;
  const box = $("#nv-pivot");
  box.innerHTML = P.secaoHtml({
    canal: "Navegantes", modo: "nvt", p: { st: STATUS, linhas, totCol, total: total(totCol), deps: [] },
    fmt: f, rot: g === "data" ? fmtDiaCurto : (d) => d, canto: GRUPOS[g].toUpperCase(), dica: "Data de referência = data da remessa",
    totalRotulo: MEDIDAS[N.medida] === "R$" ? "no total" : MEDIDAS[N.medida].toLowerCase(),
    vazio: "Nenhuma remessa neste filtro.", rodape: "Data de referência = data da remessa",
  });
  box.querySelectorAll("tbody tr").forEach((tr, i) => {
    if (linhas[i]) tr.dataset.chave = linhas[i].d;
    const v = linhas[i] ? linhas[i].v : totCol;
    for (const s of [0, 1]) {
      const td = tr.cells[s + 1];
      if (!v[s]) continue;
      td.dataset.st = s; td.tabIndex = 0; td.setAttribute("role", "button");
      td.setAttribute("aria-label", `${NOMES[s]}, ${linhas[i] ? (g === "data" ? dataBR(linhas[i].d) : linhas[i].d) : "total"}: ${f(v[s])}. Listar remessas`);
    }
  });
}

// tabela simples; cols = [título, numérica?]; células já escapadas
function tabela(cols, linhas, vazio = "Sem dados neste filtro.") {
  if (!linhas.length) return `<div class="vazio">${vazio}</div>`;
  const c = (i) => (cols[i][1] ? ' class="num"' : "");
  return `<div class="tabela-wrap nv-rolagem"><table class="t"><thead><tr>${cols.map(([t], i) => `<th${c(i)}>${t}</th>`).join("")}</tr></thead>
    <tbody>${linhas.map((l) => `<tr>${l.map((v, i) => `<td${c(i)}>${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
const barra = (n, max) => `<span class="barra-cel"><i style="width:${Math.round((90 * n) / max)}px"></i>${fmt(n)}</span>`;
function contagem(titulo, pares) {
  const max = Math.max(1, ...pares.map((p) => p[1]));
  return tabela([[titulo], ["Notas", true]], pares.map(([k, n]) => [esc(k), barra(n, max)]));
}
function grupos(arr, chave) {
  const m = new Map();
  for (const r of arr) { const k = chave(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return [...m];
}

function paineis(rows) {
  const hoje = diaN(ref());
  const aguard = rows.filter((r) => r.status === 1 && r.data_nf);
  const faixas = [["0", 0, 0], ["1", 1, 1], ["2–3", 2, 3], ["4–7", 4, 7], ["8+", 8, Infinity]];
  const idades = faixas.map(([n, a, b]) => [n, aguard.filter((r) => { const i = Math.max(0, hoje - diaN(r.data_nf)); return i >= a && i <= b; })]);
  const max = Math.max(1, ...idades.map(([, g]) => g.length));
  $("#nv-idade").innerHTML = tabela([["Dias"], ["Remessas", true], ["Valor", true]],
    aguard.length ? idades.map(([n, g]) => [n, barra(g.length, max), brl.format(soma(g, (r) => r.valor))]) : [], "Nenhuma remessa aguardando lestra.");

  const porCampo = (campo, pct) => grupos(rows, (r) => r[campo] || "(sem informação)").sort((a, b) => b[1].length - a[1].length).map(([k, g]) => {
    const n = [0, 1, 2].map((i) => g.filter((r) => r.status === i).length);
    const l = [esc(k), ...n.map(fmt), fmt(g.length)];
    if (pct) l.push(n[1] + n[2] ? `${nf1.format((100 * n[1]) / (n[1] + n[2]))}%` : "–");
    return l;
  });
  const colsSt = [["Em Operação", true], ["Aguard. Lestra", true], ["Faturado", true], ["Total", true]];
  $("#nv-transp").innerHTML = tabela([["Transportadora"], ...colsSt, [`<span title="Aguardando Lestra sobre o total com nota">% aguard. lestra</span>`, true]], porCampo("transportadora", true));
  $("#nv-ufs").innerHTML = tabela([["UF"], ...colsSt], porCampo("uf"));

  const comNota = rows.filter((r) => r.data_nf);
  $("#nv-dias").innerHTML = contagem("Dia", grupos(comNota, (r) => r.data_nf).sort((a, b) => a[0].localeCompare(b[0])).map(([d, g]) => [fmtDiaCurto(d), g.length]));
  const comHora = comNota.filter((r) => r.hora_nf != null && r.hora_nf !== "");
  $("#nv-horas-nf").innerHTML = contagem("Hora", grupos(comHora, (r) => parseInt(r.hora_nf, 10)).sort((a, b) => a[0] - b[0]).map(([h, g]) => [`${h}h`, g.length]));

  const lestras = grupos(rows.filter((r) => r.status === 2 && r.lestra != null), (r) => r.lestra);
  const med = mediana(lestras.map(([, g]) => g.length));
  $("#nv-lestras").innerHTML = `<div class="nv-numeros"><div><b>${fmt(lestras.length)}</b><span>lestras</span></div><div><b>${med == null ? "–" : nf1.format(med)}</b><span>notas por lestra (mediana)</span></div></div>`;

  const mats = grupos(filtrados(N.materiais), (r) => r.material).map(([k, g]) => [k, soma(g, (r) => r.pecas)]).sort((a, b) => b[1] - a[1]).slice(0, 15);
  $("#nv-materiais").innerHTML = tabela([["Material"], ["Peças", true]], mats.map(([k, n]) => [esc(k), fmt(n)]));
}

const COLS = [["remessa", "Remessa"], ["status", "Status"], ["data", "Remessa em"], ["data_nf", "Nota em"], ["deposito", "Depósito"],
  ["transportadora", "Transportadora"], ["uf", "UF"], ["volumes", "Volumes", true], ["valor", "Valor", true]];

function abertos() {
  const q = N.busca.trim().toLowerCase(), c = N.cel;
  const lista = filtrados(N.abertos).filter((r) => (!c || (r.status === c.status && (c.chave == null || (r[N.grupo] || "(sem informação)") === c.chave))) &&
    (!q || [r.remessa, NOMES[r.status], r.deposito, r.transportadora, r.uf].join(" ").toLowerCase().includes(q)));
  lista.sort((a, b) => {
    const x = a[N.ord] ?? "", y = b[N.ord] ?? "";
    return N.dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR", { numeric: true }));
  });
  N.lista = lista;
  const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  N.pag = Math.min(Math.max(0, N.pag), paginas - 1);
  const chip = $("#nv-cel");
  chip.hidden = !c;
  if (c) {
    const chave = c.chave == null ? "" : ` · ${N.grupo === "data" ? dataBR(c.chave) : c.chave}`;
    chip.textContent = `${NOMES[c.status]}${chave} ✕`;
    chip.setAttribute("aria-label", `Remover filtro ${NOMES[c.status]}${chave}`);
  }
  $("#nv-abertos-sub").textContent = `${fmt(lista.length)} remessa${lista.length === 1 ? "" : "s"}`;
  const valor = (r, k) => (k === "status" ? NOMES[r.status] : k === "data" || k === "data_nf" ? dataBR(r[k]) || "–"
    : k === "volumes" ? fmt(r[k]) : k === "valor" ? brl.format(r[k] || 0) : r[k] ?? "");
  $("#nv-abertos").innerHTML = lista.length ? `<div class="tabela-wrap"><table class="t"><thead><tr>${COLS.map(([k, t, num]) =>
    `<th${num ? ' class="num"' : ""} aria-sort="${N.ord === k ? (N.dir > 0 ? "ascending" : "descending") : "none"}"><button type="button" class="nv-ord" data-ord="${k}">${t}${N.ord === k ? (N.dir > 0 ? " ▲" : " ▼") : ""}</button></th>`).join("")}</tr></thead>
    <tbody>${lista.slice(N.pag * POR_PAGINA, (N.pag + 1) * POR_PAGINA).map((r) => `<tr>${COLS.map(([k, , num]) => `<td${num ? ' class="num"' : ""}>${esc(valor(r, k))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <div class="pag"><span>Página ${N.pag + 1} de ${paginas}</span><div><button type="button" class="btn" data-pg="-1"${N.pag ? "" : " disabled"}>Anterior</button><button type="button" class="btn" data-pg="1"${N.pag < paginas - 1 ? "" : " disabled"}>Próxima</button></div></div>`
    : `<div class="vazio">Nenhuma remessa em aberto neste filtro.</div>`;
}

function exporta() {
  const linhas = N.lista.map((r) => [r.remessa, NOMES[r.status], dataBR(r.data), dataBR(r.data_nf), r.deposito, r.transportadora, r.uf,
    r.volumes, r.valor == null ? "" : String(r.valor).replace(".", ",")]);
  app.baixaCsv([COLS.map((c) => c[1]), ...linhas], `navegantes_abertos_${ref().slice(0, 10)}.csv`);
}

// ------------------------------------------------------------ importação (local, até publicar)
function importar(arquivos) {
  if (!arquivos.length || app.consulta()) return;
  if (ocupado) return app.toast("Aguarde a importação em andamento.");
  if (arquivos.length > 2) return app.toast("Selecione no máximo 2 arquivos: ZSD042 e ZSD039.");
  ocupado = true;
  app.progresso(0, "Na primeira importação o navegador baixa o Python (~15 s).");
  // as importações locais anteriores vão junto (antes das novas): vale o último arquivo de cada base
  const todos = [...Object.values(N.pend).map((x) => x.arquivo), ...arquivos];
  const fim = () => { ocupado = false; app.fimProgresso(); };
  const falha = (msg) => { fim(); app.toast(msg); };
  worker ??= new Worker("assets/navegantes.worker.js");
  worker.onerror = () => { falha("Navegantes: não foi possível iniciar o motor Python."); worker.terminate(); worker = null; };
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.tipo === "passo") return app.progresso(m.i);
    if (m.tipo === "erro") { console.error("navegantes", m.passo, m.msg); return falha(`Navegantes: falha ao ${m.passo}. ${m.msg}`); }
    fim();
    const pend = {};
    for (const [tipo, i] of Object.entries(m.tipos)) {
      const envio = m.envios.find((x) => x.tipo === tipo);
      if (envio) pend[tipo] = { arquivo: todos[i], extracao: isoLocal(todos[i].lastModified), csv: envio.csv };
    }
    N.pend = pend;
    prepara(m.dash);
    app.aoMudar();
    app.toast("Bases de Navegantes processadas.");
  };
  Promise.all(todos.map((a) => a.arrayBuffer().then((buf) => ({ nome: a.name, buf, extracao: isoLocal(a.lastModified) }))))
    .then((lista) => worker.postMessage({ arquivos: lista }, lista.map((x) => x.buf)))
    .catch(() => falha("Não foi possível ler o arquivo."));
}

// bases a publicar: só o CSV anonimizado devolvido pelo motor, nunca o arquivo original
function envios() {
  return Object.entries(N.pend).map(([tipo, x]) => ({
    pasta: PASTA, tipo, extracao: x.extracao,
    nome: `NVT_${tipo.toUpperCase()}_${x.arquivo.lastModified}.csv`,
    bytes: new TextEncoder().encode(x.csv),
    msg: `Nova base Navegantes: ${tipo.toUpperCase()} (extraída ${fmtDataHora(x.extracao)})`,
    rot: `Navegantes ${tipo.toUpperCase()} ${x.arquivo.name}`,
  }));
}
const locais = () => Object.entries(N.pend).map(([tipo, x]) => `a ${tipo.toUpperCase()} de Navegantes ${x.arquivo.name}`);

function iniciar(ganchos) {
  app = ganchos;
  setInterval(checaVersao, 60000);
  document.addEventListener("visibilitychange", checaVersao);
}

window.CockpitNavegantes = { iniciar, render, importar, envios, locais, temLocal, descarta, versao };
})();

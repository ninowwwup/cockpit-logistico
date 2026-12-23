/* Cockpit Logístico — área "Navegantes" (CD B127): visão, importação local e bases a publicar.
   Lê data/navegantes.json só quando a aba é aberta. Nada aqui usa os filtros nem a base de MG. */
(function () {
"use strict";

const P = CockpitPivot;
const { esc, fmt, fmtDiaCurto, fmtDataHora } = P;
const $ = (s) => document.querySelector(s);
const STATUS = ["1. Em Operação", "2. Faturado"];
const NOMES = ["Em Operação", "Faturado"];
const CORES = ["var(--s-ecom)", "var(--s-garantia)"];   // mesma cor por status em todos os gráficos
const CANAL = "E-COMMERCE";   // Navegantes só atende E-commerce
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
  N.abertos.forEach((r) => { r.status = 0; });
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
  return arr.filter((r) => ((r.data >= ini && r.data <= fim) || (f.manter && r.status === 0)) &&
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
        <label class="nv-check"><input type="checkbox" id="nv-manter" checked> Manter em operação fora do período</label>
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
        ${cartao("Situação das remessas", "nv-rosca", "Participação de cada status")}
        ${cartao("Materiais em operação", "nv-materiais", "10 maiores em peças ainda sem nota")}
        ${cartao("Por transportadora", "nv-transp", "Remessas por status. Clique para filtrar.")}
        ${cartao("Por estado de destino", "nv-ufs", "Remessas por status. Clique para filtrar.")}
        ${cartao("Ritmo de emissão das notas", "nv-ritmo", "Notas por dia e hora: quanto mais escuro, mais notas", "largo")}
        <article class="cartao largo" id="nv-abertos-cartao">
          <header class="com-ctrl">
            <div><h2>Remessas em operação</h2><p id="nv-abertos-sub"></p></div>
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
  $("#nv-pivot").onclick = (e) => { const b = e.target.closest("button[data-acao]"); if (b) acaoPivot(b.dataset.acao); else abreCel(e); };
  $("#nv-pivot").onkeydown = (e) => { if (e.target.closest("td[data-st]") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); abreCel(e); } };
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
  const notas = ["Volumes: peças em Em Operação; volumes da nota em Faturado."];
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
  const [op, fat] = [0, 1].map((i) => rows.filter((r) => r.status === i));
  const total = (g, un) => `${fmt(soma(g, (r) => r.volumes))} ${un} · ${brl.format(soma(g, (r) => r.valor))}`;
  const velhas = op.filter((r) => hoje - diaN(r.data) > 1).length;
  const prazos = fat.filter((r) => r.data_nf).map((r) => diasUteis(r.data, r.data_nf));
  $("#nv-kpis").innerHTML =
    card("Em Operação · sem NF", fmt(op.length), total(op, "peças"), true) +
    card("Faturado · com NF", fmt(fat.length), total(fat, "volumes")) +
    card("Em operação há mais de 1 dia", fmt(velhas), "desde a data da remessa") +
    card("Prazo da remessa à nota", prazos.length ? `${nf1.format(soma(prazos, (x) => x) / prazos.length)} dia útil` : "–",
      prazos.length ? `em média · ${nf1.format((100 * prazos.filter((x) => x <= 1).length) / prazos.length)}% em até 1 dia útil` : "sem notas");
}

const fmtMedida = () => (N.medida === "valor" ? (v) => brl.format(v) : fmt);
const rotLinha = (d) => (N.grupo === "data" ? fmtDiaCurto(d) : d);
const canto = () => (N.grupo === "data" ? `DATA ${dataBR(ref())}` : GRUPOS[N.grupo].toUpperCase());

function dinamica(rows) {
  const g = N.grupo, m = new Map();
  const peso = (r) => (N.medida === "remessas" ? 1 : +r[N.medida] || 0);
  for (const r of rows) {
    const k = r[g] || "(sem informação)";
    if (!m.has(k)) m.set(k, [0, 0]);
    m.get(k)[r.status] += peso(r);
  }
  const total = (v) => v[0] + v[1];
  const linhas = [...m].map(([d, v]) => ({ d, v }))
    .sort((a, b) => (g === "data" ? a.d.localeCompare(b.d) : total(b.v) - total(a.v)));
  const totCol = [0, 1].map((i) => Math.round(100 * soma(linhas, (l) => l.v[i])) / 100);   // centavos exatos
  const f = fmtMedida();
  const p = N.pivot = { st: STATUS, linhas, totCol, total: total(totCol), deps: N.dash.dic.deposito };
  const box = $("#nv-pivot");
  box.innerHTML = P.secaoHtml({
    canal: CANAL, modo: "nvt", p, fmt: f, rot: rotLinha, canto: canto(), dica: "Data de referência = data da remessa",
    totalRotulo: N.medida === "valor" ? "no total" : MEDIDAS[N.medida].toLowerCase(), vazio: "Nenhuma remessa neste filtro.",
    rodape: `Depósitos: ${p.deps.join(", ") || "–"} · data de referência = data da remessa · base extraída em ${fmtDataHora(ref())}`,
    acoes: `<div class="nv-acoes">
      <button type="button" class="btn" data-acao="tabela"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="1.5"/><path d="M3 8h14M3 12h14M8 4v12"/></svg>Copiar tabela</button>
      <button type="button" class="btn so-desktop" data-acao="copiar">Copiar imagem</button>
      <button type="button" class="btn" data-acao="png" aria-label="Baixar imagem da dinâmica">PNG</button></div>`,
  });
  // só Em Operação tem lista de remessas
  box.querySelectorAll("tbody tr").forEach((tr, i) => {
    if (linhas[i]) tr.dataset.chave = linhas[i].d;
    const v = (linhas[i] ? linhas[i].v : totCol)[0], td = tr.cells[1];
    if (!v) return;
    td.dataset.st = 0; td.tabIndex = 0; td.setAttribute("role", "button");
    td.setAttribute("aria-label", `${NOMES[0]}, ${linhas[i] ? (g === "data" ? dataBR(linhas[i].d) : linhas[i].d) : "total"}: ${f(v)}. Listar remessas`);
  });
}

// copiar tabela / imagem da dinâmica, como no Acompanhamento Geral
async function acaoPivot(acao) {
  const p = N.pivot, f = fmtMedida(), base = fmtDataHora(ref());
  const cab = [canto(), ...p.st, "Total Geral"], nome = `E-COMMERCE_Navegantes_${ref().slice(0, 10)}.png`;
  if (acao === "tabela") {
    const n = (v) => String(Math.round(v * 100) / 100).replace(".", ",");
    return app.copiaMatriz([cab, ...p.linhas.map((l) => [N.grupo === "data" ? dataBR(l.d) : l.d, ...l.v.map((v) => (v ? n(v) : "")), n(l.v[0] + l.v[1])]),
      ["Total Geral", ...p.totCol.map(n), n(p.total)]], `E-commerce · CD Navegantes · base ${base}`,
    "Tabela de Navegantes copiada. Cole no Excel (Ctrl+V).", "dinamica-navegantes.csv");
  }
  const img = () => app.blobDe(app.canvasTabela({
    titulo: `${CANAL} · NAVEGANTES${N.medida === "remessas" ? "" : ` (${MEDIDAS[N.medida]})`}`, cab,
    corpo: p.linhas.map((l) => [rotLinha(l.d), ...l.v.map((v) => (v ? f(v) : "")), f(l.v[0] + l.v[1])]),
    total: ["Total Geral", ...p.totCol.map(f), f(p.total)], rodape: `Base SAP extraída em ${base} · Cockpit Logístico`,
  }));
  if (acao === "png") return app.baixa(await img(), nome);
  try { await navigator.clipboard.write([new ClipboardItem({ "image/png": img() })]); app.toast("Imagem copiada."); }
  catch { app.baixa(await img(), nome); app.toast("Cópia bloqueada. Imagem baixada."); }
}

function grupos(arr, chave) {
  const m = new Map();
  for (const r of arr) { const k = chave(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return [...m];
}

function rosca(rows) {
  const n = [0, 1].map((i) => rows.filter((r) => r.status === i)), tot = rows.length, box = $("#nv-rosca");
  if (!tot) { box.innerHTML = `<div class="vazio">Sem dados neste filtro.</div>`; return; }
  const R = 70, C = 2 * Math.PI * R, partes = n.map((g) => g.length / tot), pct = (x) => `${nf1.format(100 * x)}%`;
  const vao = partes[0] && partes[1] ? 3 : 0;          // respiro entre as fatias
  let ini = 0;
  const arcos = partes.map((x, i) => {
    if (!x) return "";
    const a = `<circle cx="90" cy="90" r="${R}" fill="none" stroke="${CORES[i]}" stroke-width="26" stroke-dasharray="${Math.max(1, x * C - vao)} ${C}" stroke-dashoffset="${-ini * C}" transform="rotate(-90 90 90)"><title>${NOMES[i]}: ${fmt(n[i].length)} remessas (${pct(x)})</title></circle>`;
    ini += x;
    return a;
  }).join("");
  box.innerHTML = `<div class="nv-rosca"><svg viewBox="0 0 180 180" role="img" aria-label="${pct(partes[1])} das remessas faturadas">${arcos}
      <text x="90" y="90" class="nv-rosca-n">${pct(partes[1])}</text><text x="90" y="108" class="nv-rosca-t">faturado</text></svg>
    <ul>${n.map((g, i) => `<li><i style="background:${CORES[i]}"></i><div><span>${NOMES[i]}</span><b>${fmt(g.length)}</b><small>${pct(partes[i])} · ${brl.format(soma(g, (r) => r.valor))}</small></div></li>`).join("")}</ul></div>`;
}

// barras empilhadas por status; o que passa de `lim` vira "Outros"
function barrasStatus(id, campo, rows, lim) {
  let g = grupos(rows, (r) => r[campo] || "(sem informação)").sort((a, b) => b[1].length - a[1].length);
  if (g.length > lim + 1) g = [...g.slice(0, lim), [`Outros (${g.length - lim})`, g.slice(lim).flatMap((x) => x[1])]];
  // "BRASPRESS TRANSPORTES URGENTES LTDA" -> "BRASPRESS" no eixo (só se não ficar ambíguo)
  const curto = (k) => k.replace(/ (TRANSPORT|LOGISTIC).*$/, ""), curtos = g.map((x) => curto(x[0]));
  const nomes = g.map((x, i) => (curtos.indexOf(curtos[i]) === curtos.lastIndexOf(curtos[i]) ? curtos[i] : x[0]));
  const validos = new Set(N.dash.dic[campo]);
  app.barrasH($(id), {
    cats: nomes, unidade: "remessas", rotTotal: "Total",
    series: NOMES.map((nome, i) => ({ nome, cor: CORES[i], valores: g.map((x) => x[1].filter((r) => r.status === i).length) })),
    aoClicar: (nome) => { const k = g[nomes.indexOf(nome)][0]; if (!validos.has(k)) return; app.escondeTip(); N.f[campo] = N.f[campo] === k ? "" : k; N.cel = null; N.pag = 0; render(); },
  });
}

// mapa de calor dia × hora da emissão (até 14 dias mais recentes)
function ritmo(rows) {
  const notas = rows.filter((r) => r.data_nf && r.hora_nf), box = $("#nv-ritmo");
  if (!notas.length) { box.innerHTML = `<div class="vazio">Nenhuma nota neste filtro.</div>`; return; }
  const hora = (r) => parseInt(r.hora_nf, 10), todos = [...new Set(notas.map((r) => r.data_nf))].sort(), dias = todos.slice(-14);
  const vis = notas.filter((r) => r.data_nf >= dias[0]), hs = vis.map(hora);
  const h0 = Math.min(...hs), horas = Array.from({ length: Math.max(...hs) - h0 + 1 }, (_, i) => h0 + i);
  const m = Object.fromEntries(dias.map((d) => [d, {}])), porHora = {};
  for (const r of vis) { const h = hora(r); m[r.data_nf][h] = (m[r.data_nf][h] || 0) + 1; porHora[h] = (porHora[h] || 0) + 1; }
  const max = Math.max(...dias.flatMap((d) => Object.values(m[d])));
  const pico = horas.reduce((a, h) => ((porHora[h] || 0) > (porHora[a] || 0) ? h : a), h0);
  const sem = (d) => ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][new Date(`${d}T00:00:00Z`).getUTCDay()];
  const cel = (d, h) => {
    const v = m[d][h] || 0;
    return `<td style="background:${v ? `rgba(var(--heat), ${(0.1 + 0.85 * (v / max)).toFixed(3)})` : "var(--surface-2)"}" title="${fmtDiaCurto(d)}, ${h}h: ${fmt(v)} nota${v === 1 ? "" : "s"}"></td>`;
  };
  box.innerHTML = `<div class="heat-leg"><span>0</span><i class="heat-escala seq"></i><span>${fmt(max)} notas/h</span>
      <small>Pico: ${pico}h, com ${nf1.format((100 * porHora[pico]) / vis.length)}% das notas${todos.length > dias.length ? " · últimos 14 dias com notas" : ""}</small></div>
    <table class="heat nv-heat" aria-label="Notas emitidas por dia e hora">
    <thead><tr><th scope="col"><span class="sr">Dia</span></th>${horas.map((h) => `<th scope="col">${h}h</th>`).join("")}<th scope="col" class="tot">Total</th></tr></thead>
    <tbody>${dias.map((d) => `<tr><th scope="row">${fmtDiaCurto(d)} <small>${sem(d)}</small></th>${horas.map((h) => cel(d, h)).join("")}<td class="tot">${fmt(soma(Object.values(m[d]), (x) => x))}</td></tr>`).join("")}</tbody></table>`;
}

function paineis(rows) {
  rosca(rows);
  barrasStatus("#nv-transp", "transportadora", rows, 8);
  barrasStatus("#nv-ufs", "uf", rows, 8);
  ritmo(rows);
  const mats = grupos(filtrados(N.materiais), (r) => r.material).map(([k, g]) => [k, soma(g, (r) => r.pecas)]).sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (mats.length) app.barrasH($("#nv-materiais"), { cats: mats.map((x) => x[0]), unidade: "peças", series: [{ nome: "Peças", cor: CORES[0], valores: mats.map((x) => x[1]) }] });
  else $("#nv-materiais").innerHTML = `<div class="vazio">Nenhum material em operação neste filtro.</div>`;
}

const COLS = [["remessa", "Remessa"], ["data", "Remessa em"], ["deposito", "Depósito"],
  ["transportadora", "Transportadora"], ["uf", "UF"], ["volumes", "Peças", true], ["valor", "Valor", true]];

function abertos() {
  const q = N.busca.trim().toLowerCase(), c = N.cel;
  const lista = filtrados(N.abertos).filter((r) => (!c || (r.status === c.status && (c.chave == null || (r[N.grupo] || "(sem informação)") === c.chave))) &&
    (!q || [r.remessa, r.deposito, r.transportadora, r.uf].join(" ").toLowerCase().includes(q)));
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
  const valor = (r, k) => (k === "data" ? dataBR(r[k]) || "–"
    : k === "volumes" ? fmt(r[k]) : k === "valor" ? brl.format(r[k] || 0) : r[k] ?? "");
  $("#nv-abertos").innerHTML = lista.length ? `<div class="tabela-wrap"><table class="t"><thead><tr>${COLS.map(([k, t, num]) =>
    `<th${num ? ' class="num"' : ""} aria-sort="${N.ord === k ? (N.dir > 0 ? "ascending" : "descending") : "none"}"><button type="button" class="nv-ord" data-ord="${k}">${t}${N.ord === k ? (N.dir > 0 ? " ▲" : " ▼") : ""}</button></th>`).join("")}</tr></thead>
    <tbody>${lista.slice(N.pag * POR_PAGINA, (N.pag + 1) * POR_PAGINA).map((r) => `<tr>${COLS.map(([k, , num]) => `<td${num ? ' class="num"' : ""}>${esc(valor(r, k))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <div class="pag"><span>Página ${N.pag + 1} de ${paginas}</span><div><button type="button" class="btn" data-pg="-1"${N.pag ? "" : " disabled"}>Anterior</button><button type="button" class="btn" data-pg="1"${N.pag < paginas - 1 ? "" : " disabled"}>Próxima</button></div></div>`
    : `<div class="vazio">Nenhuma remessa em operação neste filtro.</div>`;
}

function exporta() {
  const linhas = N.lista.map((r) => [r.remessa, dataBR(r.data), r.deposito, r.transportadora, r.uf,
    r.volumes, r.valor == null ? "" : String(r.valor).replace(".", ",")]);
  app.baixaCsv([COLS.map((c) => c[1]), ...linhas], `navegantes_em_operacao_${ref().slice(0, 10)}.csv`);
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

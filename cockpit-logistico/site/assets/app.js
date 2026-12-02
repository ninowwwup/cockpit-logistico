/* Cockpit Logístico — front-end (sem dependências externas, exceto o Pyodide carregado sob demanda no import) */
(() => {
"use strict";

// ============================================================ estado
const S = {
  dash: null, origem: "publicado", historico: [],
  filtros: { canal: "TODOS", centro: "TODOS", deposito: "TODOS" },
  aba: "visao",
  local: null,            // { arquivo: File, csv: string, nome }
  publicadoExtracao: null,
  cub: null,              // cubagem.json (publicado ou importado)
  cubLocal: null,         // { arquivo: File, anon, nomeAnon } quando a cubagem importada ainda não foi publicada
  sub: "desempenho",      // sub-aba de Transportadoras
  ped: { busca: "", status: "TODOS", prazo: "TODOS", mud: "TODOS", transp: "TODOS", wms: "TODOS", corte: false, ord: "idade", dir: -1, pag: 0 },
};
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const NS = "http://www.w3.org/2000/svg";
const CORES_CANAL = { "E-COMMERCE": "var(--s-ecom)", "LOJAS": "var(--s-lojas)", "GARANTIA": "var(--s-garantia)" };
const NOME_CANAL = { "E-COMMERCE": "E-commerce", "LOJAS": "Lojas", "GARANTIA": "Garantia" };
const nf = new Intl.NumberFormat("pt-BR");
const nf1 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const fmt = (v) => (v == null || isNaN(v) ? "–" : nf.format(Math.round(v)));
const MES = ["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"];
const CELULAR = matchMedia("(max-width: 760px)");
const TOQUE = matchMedia("(hover: none) and (pointer: coarse)");   // celulares e tablets
const PODE_COMPARTILHAR = !!(navigator.canShare && window.File && (() => { try { return navigator.canShare({ files: [new File([""], "x.png", { type: "image/png" })] }); } catch { return false; } })());

// datas da base estão em horário de Brasília (UTC-3)
const dtBR = (iso) => (iso ? new Date(iso + "-03:00") : null);
const partesBR = (d) => {
  const x = new Date(d.getTime() - 3 * 3600e3);
  return { a: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), h: x.getUTCHours(), mi: x.getUTCMinutes() };
};
const pad = (n) => String(n).padStart(2, "0");
const fmtDataHora = (iso) => { if (!iso) return "–"; const p = partesBR(dtBR(iso)); return `${pad(p.d)}/${pad(p.m + 1)} ${pad(p.h)}:${pad(p.mi)}`; };
const fmtDiaCurto = (ymd) => { const [a, m, d] = ymd.split("-"); return `${pad(+d)}/${MES[+m - 1]}`; };
const fmtDiaLongo = (ymd) => { const [a, m, d] = ymd.split("-"); return `${d}/${m}/${a}`; };
const fmtHoras = (h) => {
  if (h == null) return "–";
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 48) return `${nf1.format(h)} h`;
  const t = Math.round(h);
  return `${Math.floor(t / 24)}d ${t % 24}h`;
};
const fmtIdade = (min) => {
  if (min < 1) return "agora";
  if (min < 60) return `há ${Math.round(min)} min`;
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  if (h < 24) return `há ${h}h${m ? pad(m) : ""}`;
  const d = Math.floor(h / 24);
  return `há ${d} dia${d > 1 ? "s" : ""}${h % 24 ? ` e ${h % 24}h` : ""}`;
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// prazo de faturamento: cores de estado (sempre com rótulo, nunca só a cor)
const SIT_COR = {
  "No prazo": "var(--good)", "Em risco": "var(--warning)", "Atrasado": "var(--critical)",
  "Faturado no prazo": "var(--good)", "Faturado fora do prazo": "var(--critical)", "Sem data de faturamento": "var(--axis)",
};
const SIT_ABERTAS = ["No prazo", "Em risco", "Atrasado"];
const fmtPct = (v) => (v == null || !isFinite(v) ? "–" : `${nf1.format(v * 100)}%`);
function mudPill(p) {
  const m = p["Mudança"];
  if (!m) return "–";
  const t = p["Status anterior"] ? `Antes: ${p["Status anterior"]}` : "Não estava na base anterior";
  return `<span class="pill" title="${esc(t)}"><i style="background:${MUD_COR[m] || "var(--axis)"}"></i>${esc(m)}</span>`;
}
function prazoPill(p) {
  const s = p["Situação prazo"];
  if (!s) return "–";
  let det = "";
  if (SIT_ABERTAS.includes(s) && p.limite != null) {
    const h = p.limite;
    det = h >= 0 ? ` · vence em ${fmtHoras(h)}` : ` · há ${fmtHoras(-h)}`;
  }
  const curto = { "Faturado no prazo": "No prazo", "Faturado fora do prazo": "Fora do prazo", "Sem data de faturamento": "Sem data" }[s] || s;
  return `<span class="pill" title="${esc(s)} · prazo de ${p["Prazo (h)"] ?? "–"}h do cadastro ao faturamento"><i style="background:${SIT_COR[s]}"></i>${esc(curto)}${det}</span>`;
}

// mudança entre a base anterior e a atual (classes em ordem de leitura)
const MUD = [
  ["Entrou", "var(--axis)", "pedidos novos na base"],
  ["Avançou", "var(--good)", "passaram para uma etapa seguinte"],
  ["Expedido", "var(--good)", "saíram da operação"],
  ["Andou na etapa", "var(--axis)", "tiveram movimento na mesma etapa"],
  ["Sem movimento", "var(--axis)", "nada mudou, ainda no prazo"],
  ["Travado", "var(--critical)", "sem movimento e atrasados"],
  ["Voltou de etapa", "var(--warning)", "regrediram de etapa no WMS"],
  ["Cancelado", "var(--axis)", "cancelados no período"],
  ["Concluído", "var(--axis)", "já expedidos ou cancelados antes"],
  ["Saiu da janela", "var(--axis)", "cadastrados antes do início da base nova"],
  ["Não encontrado", "var(--warning)", "estavam na anterior e sumiram"],
];
const MUD_COR = Object.fromEntries(MUD.map(([k, c]) => [k, c]));

// {cols, rows} -> array de objetos
const objs = (t) => (t ? t.rows.map((r) => Object.fromEntries(t.cols.map((c, i) => [c, r[i]]))) : []);
const filtra = (arr) => arr.filter((r) =>
  (S.filtros.canal === "TODOS" || r.Canal === S.filtros.canal) &&
  (S.filtros.centro === "TODOS" || r.Centro === S.filtros.centro) &&
  (S.filtros.deposito === "TODOS" || r["Depósito"] === S.filtros.deposito));
const soma = (arr, k) => arr.reduce((a, r) => a + (+r[k] || 0), 0);
const agrupa = (arr, fk, fv = (g) => g.length) => {
  const m = new Map();
  for (const r of arr) { const k = fk(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return new Map([...m].map(([k, g]) => [k, fv(g)]));
};

// ============================================================ carga de dados
let T = {}; // tabelas derivadas do dash atual

function prepara(dash) {
  S.dash = dash;
  T = {
    acomp: objs(dash.acompanhamento),
    acompWms: dash.acompanhamento_wms ? objs(dash.acompanhamento_wms) : [],
    tmix: dash.transp_mix ? objs(dash.transp_mix) : [],
    ateFat: dash.ate_faturar ? objs(dash.ate_faturar) : [],
    status: objs(dash.status),
    series: objs(dash.series),
    hora: objs(dash.hora),
    transp: objs(dash.transportadoras),
    pedidos: objs(dash.pedidos_abertos),
    sla: objs(dash.sla),
    mudResumo: dash.comparativo ? objs(dash.comparativo.resumo) : [],
    mudMatriz: dash.comparativo ? objs(dash.comparativo.matriz) : [],
    transf: dash.transferencias ? objs(dash.transferencias) : [],
  };
  const ref = dtBR(dash.meta.data_extracao).getTime();
  for (const p of [...T.pedidos, ...T.transf]) {
    p.idade = (ref - dtBR(p["Cadastrada em"]).getTime()) / 3600e3;
    const ult = ["Expedido em", "Faturado em", "Conferido em", "Separado em", "Onda Gerada em", "Cadastrada em"].find((c) => p[c]);
    p.parado = (ref - dtBR(p[ult]).getTime()) / 3600e3;
    p.limite = p["Limite prazo"] ? (dtBR(p["Limite prazo"]).getTime() - ref) / 3600e3 : null;
  }
  const p = partesBR(dtBR(dash.meta.data_extracao));
  T.hoje = `${p.a}-${pad(p.m + 1)}-${pad(p.d)}`;
  const o = new Date(Date.UTC(p.a, p.m, p.d) - 86400e3);
  T.ontem = `${o.getUTCFullYear()}-${pad(o.getUTCMonth() + 1)}-${pad(o.getUTCDate())}`;
  T.horaRef = p.h;
  montaFiltros();
}

// Cubagem (m³): arquivo à parte, importado ~1x por dia. Não existir não é erro e não entra no alarme de atualização.
async function buscaCubagem() {
  try { const r = await fetch("data/cubagem.json", { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; }
}
async function atualizaCubPublicada() {
  if (S.origem !== "publicado" || S.cubLocal || !S.dash) return;
  const c = await buscaCubagem();
  if (!c || (S.cub && c.meta.processado_em === S.cub.meta.processado_em)) return;
  // só troca em silêncio se for coerente com a base na tela (mesma principal) ou uma cubagem nova
  if ((c.meta.principal && c.meta.principal.data_extracao === S.dash.meta.data_extracao) || !S.cub || c.meta.data_extracao !== S.cub.meta.data_extracao) { S.cub = c; render(); }
}
function atualizaSeloCub() {
  const el = $("#cub-selo");
  el.hidden = !S.cub;
  if (S.cub) el.textContent = `Cubagem: extraída ${fmtDataHora(S.cub.meta.data_extracao)}${S.cubLocal ? " (local)" : ""}`;
}

async function carregaPublicado(silencioso = false) {
  try {
    const [r1, r2] = await Promise.all([
      fetch("data/dashboard.json", { cache: "no-store" }),
      fetch("data/historico.json", { cache: "no-store" }),
    ]);
    if (!r1.ok) throw new Error("sem base publicada");
    S.offline = r1.headers.get("X-Cockpit-Offline") === "1";
    $("#faixa-offline").hidden = !S.offline;
    const dash = await r1.json();
    S.historico = r2.ok ? await r2.json() : [];
    S.publicadoExtracao = dash.meta.data_extracao;
    if (silencioso) return dash;
    S.origem = "publicado"; S.local = null; S.cubLocal = null;
    S.cub = await buscaCubagem();
    prepara(dash);
    render();
  } catch (e) {
    if (silencioso) return null;
    estadoVazio();
  }
}

function estadoVazio() {
  $("#frescor-titulo").textContent = "Nenhuma base publicada";
  $("#frescor-detalhe").textContent = "Importe a exportação do Senior WMS";
  $("#frescor").dataset.nivel = "critico";
  $("#kpis").innerHTML = `<div class="cartao largo vazio" style="grid-column:1/-1">Ainda não há base publicada. Use <b>Importar base</b> ou arraste o arquivo exportado do Senior WMS para esta página.</div>`;
}

// ============================================================ flag de atualização
function atualizaFrescor() {
  if (!S.dash) return;
  const lim = S.dash.regras.flag_atualizacao_horas || { verde_ate: 2, amarelo_ate: 4 };
  const min = (Date.now() - dtBR(S.dash.meta.data_extracao).getTime()) / 60000;
  const nivel = min <= lim.verde_ate * 60 ? "ok" : min <= lim.amarelo_ate * 60 ? "atencao" : "critico";
  const rot = { ok: "Base atualizada", atencao: "Base desatualizando", critico: "Base desatualizada" }[nivel];
  const el = $("#frescor");
  el.dataset.nivel = nivel;
  const rotCurto = { ok: "Atualizada", atencao: "Atenção", critico: "Desatualizada" }[nivel];
  $("#frescor-titulo").textContent = CELULAR.matches ? `${rotCurto} · ${fmtIdade(min).replace("há ", "")}` : `${rot} · ${fmtIdade(min)}`;
  const ult = S.historico.length ? S.historico[S.historico.length - 1] : null;
  const por = S.origem === "publicado" && ult && ult.data_extracao === S.dash.meta.data_extracao ? ` · enviada por ${ult.enviado_por}` : "";
  $("#frescor-detalhe").textContent = `Extraída do WMS em ${fmtDataHora(S.dash.meta.data_extracao)}${por}`;
  el.title = `Verde até ${lim.verde_ate}h, amarelo até ${lim.amarelo_ate}h, vermelho acima disso.\nProcessada em ${fmtDataHora(S.dash.meta.processado_em)}.`;
  document.title = `${nivel === "ok" ? "🟢" : nivel === "atencao" ? "🟡" : "🔴"} Cockpit Logístico · ${fmtDataHora(S.dash.meta.data_extracao)}`;
  // app instalado: selo no ícone quando a base está desatualizada (Android/desktop; iOS 16.4+)
  try {
    if (nivel === "critico" && navigator.setAppBadge) navigator.setAppBadge(1);
    else if (navigator.clearAppBadge) navigator.clearAppBadge();
  } catch {}
}

// ============================================================ filtros
function montaFiltros() {
  const ordem = S.dash.regras.ordem_canais;
  const seg = $("#f-canal");
  seg.innerHTML = ["TODOS", ...ordem].map((c) =>
    `<button data-c="${c}" aria-pressed="${S.filtros.canal === c}">${c === "TODOS" ? "Todos" : `<i style="background:${CORES_CANAL[c]}"></i>${NOME_CANAL[c] || c}`}</button>`).join("");
  seg.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    S.filtros = { canal: b.dataset.c, centro: "TODOS", deposito: "TODOS" };
    montaFiltros(); render();
  };
  const base = T.status.filter((r) => S.filtros.canal === "TODOS" || r.Canal === S.filtros.canal);
  const centros = [...new Set(base.map((r) => r.Centro))].sort();
  const deps = [...new Set(base.filter((r) => S.filtros.centro === "TODOS" || r.Centro === S.filtros.centro).map((r) => r["Depósito"]))].sort();
  const opt = (v, arr) => `<option value="TODOS">Todos</option>` + arr.map((x) => `<option ${x === v ? "selected" : ""}>${x}</option>`).join("");
  if (!centros.includes(S.filtros.centro)) S.filtros.centro = "TODOS";
  if (!deps.includes(S.filtros.deposito)) S.filtros.deposito = "TODOS";
  $("#f-centro").innerHTML = opt(S.filtros.centro, centros);
  $("#f-deposito").innerHTML = opt(S.filtros.deposito, deps);
}
$("#f-centro").onchange = (e) => { S.filtros.centro = e.target.value; montaFiltros(); render(); };
$("#f-deposito").onchange = (e) => { S.filtros.deposito = e.target.value; render(); };

// ============================================================ abas
$(".abas").onclick = (e) => {
  const b = e.target.closest("button[data-aba]"); if (!b) return;
  S.aba = b.dataset.aba;
  $$(".abas button").forEach((x) => x.setAttribute("aria-selected", x === b));
  $$(".aba").forEach((s) => (s.hidden = s.id !== `aba-${S.aba}`));
  history.replaceState(null, "", `#${S.aba}`);
  render();
};

// ============================================================ tooltip
const tip = $("#tooltip");
function mostraTip(html, ev) {
  tip.innerHTML = html; tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
  tip.style.left = x + "px"; tip.style.top = y + "px";
}
const escondeTip = () => (tip.hidden = true);
const linhaTip = (cor, nome, valor) => `<div class="l"><span>${cor ? `<i style="background:${cor}"></i>` : ""}${esc(nome)}</span><span class="n">${valor}</span></div>`;

// ============================================================ helpers SVG
function el(tag, attrs = {}, pai) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (pai) pai.appendChild(e);
  return e;
}
const ctxMedida = document.createElement("canvas").getContext("2d");
function medeTexto(t) { ctxMedida.font = '12.5px "Fira Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'; return ctxMedida.measureText(t).width; }
function ticksLimpos(max, n = 4) {
  if (max <= 0) return [0, 1];
  const bruto = max / n, mag = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= bruto);
  const t = []; for (let v = 0; v <= max + passo * 0.001; v += passo) t.push(v);
  if (t[t.length - 1] < max) t.push(t[t.length - 1] + passo);
  return t;
}
const fmtTick = (v) => (v >= 10000 ? `${nf.format(v / 1000)}K` : nf.format(v));
function pathBarraH(x, y, w, h, r) { // arredonda só a ponta direita
  r = Math.min(r, w, h / 2);
  return `M${x},${y}h${w - r}a${r},${r} 0 0 1 ${r},${r}v${h - 2 * r}a${r},${r} 0 0 1 -${r},${r}h-${w - r}z`;
}
function pathColuna(x, y, w, h, r) { // arredonda só o topo
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}v-${h - r}a${r},${r} 0 0 1 ${r},-${r}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}v${h - r}z`;
}
function legenda(itens, linha = false) {
  return `<div class="legenda">${itens.map((i) => `<span><i class="${linha ? "linha" : ""}" style="background:${i.cor}"></i>${esc(i.nome)}</span>`).join("")}</div>`;
}

// no celular, rótulos longos viram versões curtas (o nome completo continua no tooltip e na tabela)
const ROT_CURTO = {
  "1. Importado / Gerar Onda": "1. Importado", "2. Separação Iniciada": "2. Separação",
  "3. Separação Concluída / Conferência": "3. Conferência", "4. Enviado Faturamento": "4. Env. fatur.",
  "5. Faturado": "5. Faturado",
};
function rotuloCurto(c, W) {
  if (W >= 560) return c;
  if (ROT_CURTO[c]) return ROT_CURTO[c];
  const lim = W < 400 ? 16 : 22;
  return c.length > lim ? c.slice(0, lim - 1).trimEnd() + "…" : c;
}

// barras horizontais empilhadas
function barrasH(cont, { cats, series, total = true, unidade = "pedidos", aoClicar = null }) {
  cont.innerHTML = "";
  const vis = series.filter((s) => s.valores.some((v) => v > 0));
  if (!cats.length || !vis.length) { cont.innerHTML = `<div class="vazio">Sem pedidos para este filtro</div>`; return; }
  if (vis.length > 1) cont.insertAdjacentHTML("beforeend", legenda(vis.map((s) => ({ nome: s.nome, cor: s.cor }))));
  const W0 = Math.max(cont.clientWidth, 280);
  const originais = cats;
  const curtos = cats.map((c) => rotuloCurto(String(c), W0));
  cats = curtos;
  const maxRot = Math.max(...cats.map((c) => medeTexto(String(c))));
  const W = W0, padE = Math.min(Math.max(70, maxRot + 18), W * 0.45), padD = W < 480 ? 46 : 64, linhaH = 34, barH = 22;
  const H = cats.length * linhaH + 26;
  const tot = cats.map((_, i) => vis.reduce((a, s) => a + (s.valores[i] || 0), 0));
  const ticks = ticksLimpos(Math.max(...tot, 1));
  const max = ticks[ticks.length - 1], larg = W - padE - padD;
  const sx = (v) => (v / max) * larg;
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: H, role: "img" });
  const g = el("g", { class: "grid" }, svg), ex = el("g", { class: "eixo" }, svg);
  ticks.forEach((t) => {
    const x = padE + sx(t);
    el("line", { x1: x, x2: x, y1: 0, y2: H - 22 }, g);
    el("text", { x, y: H - 6, "text-anchor": "middle" }, ex).textContent = fmtTick(t);
  });
  cats.forEach((c, i) => {
    const y = i * linhaH + (linhaH - barH) / 2;
    const t = el("text", { x: padE - 12, y: y + barH / 2 + 4, "text-anchor": "end", class: "cat" }, svg);
    t.textContent = c;
    if (aoClicar) { t.style.cursor = "pointer"; t.addEventListener("click", () => aoClicar(originais[i])); }
    let x = padE;
    const segs = vis.map((s) => ({ s, v: s.valores[i] || 0 })).filter((o) => o.v > 0);
    segs.forEach((o, j) => {
      const w = Math.max(sx(o.v) - (j < segs.length - 1 ? 2 : 0), 1);
      const ultimo = j === segs.length - 1;
      const p = el("path", { d: ultimo ? pathBarraH(x, y, w, barH, 4) : `M${x},${y}h${w}v${barH}h-${w}z`, fill: o.s.cor, class: "seg-h" }, svg);
      const html = `<b>${esc(c)}</b>${vis.length > 1 ? linhaTip(o.s.cor, o.s.nome, fmt(o.v)) + linhaTip("", "Total da etapa", fmt(tot[i])) : linhaTip("", unidade, fmt(o.v))}`;
      if (aoClicar) { p.style.cursor = "pointer"; p.addEventListener("click", () => aoClicar(originais[i])); }
      p.addEventListener("mousemove", (e) => mostraTip(html, e));
      p.addEventListener("mouseleave", escondeTip);
      x += sx(o.v);
    });
    if (total) el("text", { x: padE + sx(tot[i]) + 8, y: y + barH / 2 + 4, class: "valor-fim" }, svg).textContent = fmt(tot[i]);
  });
  el("line", { x1: padE, x2: padE, y1: 0, y2: H - 22, class: "base" }, svg);
  cont.appendChild(svg);
}

// linhas com crosshair
function linhas(cont, { xs, rotX, series, formatoY = fmt, nomeX = (x) => x, maxY = null }) {
  cont.innerHTML = "";
  if (!xs.length) { cont.innerHTML = `<div class="vazio">Sem dados para este filtro</div>`; return; }
  if (series.length > 1) cont.insertAdjacentHTML("beforeend", legenda(series.map((s) => ({ nome: s.nome, cor: s.cor })), true));
  const W = Math.max(cont.clientWidth, 280), H = W < 480 ? 210 : 240, pE = W < 480 ? 40 : 48, pD = W < 480 ? 44 : 56, pT = 10, pB = 26;
  const vals = series.flatMap((s) => s.valores.filter((v) => v != null));
  const ticks = maxY ? [0, maxY / 4, maxY / 2, (3 * maxY) / 4, maxY] : ticksLimpos(Math.max(...vals, 1));
  const max = ticks[ticks.length - 1];
  const sx = (i) => pE + (xs.length === 1 ? (W - pE - pD) / 2 : (i / (xs.length - 1)) * (W - pE - pD));
  const sy = (v) => pT + (1 - v / max) * (H - pT - pB);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: H, role: "img" });
  const g = el("g", { class: "grid" }, svg), ex = el("g", { class: "eixo" }, svg);
  ticks.forEach((t) => {
    el("line", { x1: pE, x2: W - pD, y1: sy(t), y2: sy(t) }, g);
    el("text", { x: pE - 8, y: sy(t) + 4, "text-anchor": "end" }, ex).textContent = maxY ? formatoY(t) : fmtTick(t);
  });
  const passo = Math.ceil(xs.length / Math.floor((W - pE - pD) / 56));
  xs.forEach((x, i) => {
    if (i % passo === 0 || i === xs.length - 1) el("text", { x: sx(i), y: H - 6, "text-anchor": "middle" }, ex).textContent = rotX(x);
  });
  el("line", { x1: pE, x2: W - pD, y1: sy(0), y2: sy(0), class: "base" }, svg);
  const cross = el("line", { y1: pT, y2: H - pB, class: "cross", visibility: "hidden" }, svg);
  const fins = [];
  series.forEach((s) => {
    let d = "", aberto = false;
    s.valores.forEach((v, i) => {
      if (v == null) { aberto = false; return; }
      d += `${aberto ? "L" : "M"}${sx(i)},${sy(v)}`; aberto = true;
    });
    el("path", { d, fill: "none", stroke: s.cor, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
    const li = s.valores.map((v, i) => (v != null ? i : -1)).filter((i) => i >= 0).pop();
    if (li != null) {
      el("circle", { cx: sx(li), cy: sy(s.valores[li]), r: 4.5, fill: s.cor, stroke: "var(--surface-1)", "stroke-width": 2 }, svg);
      fins.push({ y: sy(s.valores[li]), x: sx(li), v: s.valores[li] });
    }
  });
  // rótulos de fim, só se não colidirem
  fins.sort((a, b) => a.y - b.y);
  fins.forEach((f, i) => {
    if (i > 0 && Math.abs(f.y - fins[i - 1].y) < 14) return;
    el("text", { x: f.x + 8, y: f.y + 4, class: "valor-fim" }, svg).textContent = formatoY(f.v);
  });
  const dots = series.map((s) => el("circle", { r: 4.5, fill: s.cor, stroke: "var(--surface-1)", "stroke-width": 2, visibility: "hidden" }, svg));
  const alvo = el("rect", { x: pE, y: pT, width: W - pE - pD, height: H - pT - pB, class: "alvo" }, svg);
  alvo.addEventListener("mousemove", (e) => {
    const r = svg.getBoundingClientRect(), mx = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(xs.length - 1, Math.round(((mx - pE) / (W - pE - pD)) * (xs.length - 1))));
    cross.setAttribute("x1", sx(i)); cross.setAttribute("x2", sx(i)); cross.setAttribute("visibility", "visible");
    series.forEach((s, k) => {
      const v = s.valores[i];
      if (v == null) dots[k].setAttribute("visibility", "hidden");
      else { dots[k].setAttribute("cx", sx(i)); dots[k].setAttribute("cy", sy(v)); dots[k].setAttribute("visibility", "visible"); }
    });
    mostraTip(`<b>${esc(nomeX(xs[i]))}</b>` + series.map((s) => linhaTip(s.cor, s.nome, s.valores[i] == null ? "–" : formatoY(s.valores[i]))).join(""), e);
  });
  alvo.addEventListener("mouseleave", () => { cross.setAttribute("visibility", "hidden"); dots.forEach((d) => d.setAttribute("visibility", "hidden")); escondeTip(); });
  cont.appendChild(svg);
}

// ============================================================ VISÃO GERENCIAL
function kpi({ rotulo, valor, det = "", hero = false, delta = null }) {
  let d = "";
  if (delta) {
    const { v, bomSeSobe, rot, fmtV = (x) => nf.format(x) } = delta;
    if (v != null && isFinite(v)) {
      const cls = Math.abs(v) < 1e-9 || bomSeSobe == null ? "neutro" : (v > 0) === bomSeSobe ? "bom" : "ruim";
      const seta = v > 0 ? "▲" : v < 0 ? "▼" : "■";
      d = `<span class="delta ${cls}">${seta} ${v > 0 ? "+" : ""}${fmtV(v)}</span> ${rot}`;
    }
  }
  return `<div class="kpi ${hero ? "hero" : ""}"><div class="rotulo">${rotulo}</div><div class="valor">${valor}</div><div class="det">${d || det}</div></div>`;
}

function anteriorHistorico() {
  if (S.filtros.centro !== "TODOS" || S.filtros.deposito !== "TODOS") return null;
  const atual = S.dash.meta.data_extracao;
  const ant = S.historico.filter((h) => h.data_extracao < atual).pop();
  if (!ant) return null;
  const st = S.dash.regras.status_no_acompanhamento;
  const canais = S.filtros.canal === "TODOS" ? Object.keys(ant.acompanhamento_por_canal) : [S.filtros.canal];
  let op = 0, col = 0;
  for (const c of canais) {
    const m = ant.acompanhamento_por_canal[c] || {};
    st.slice(0, 4).forEach((s) => (op += m[s] || 0));
    col += m[st[4]] || 0;
  }
  return { op, col, quando: ant.data_extracao };
}

function renderVisao() {
  const st = S.dash.regras.status_no_acompanhamento;
  const status = filtra(T.status);
  const backlog = soma(status.filter((r) => st.slice(0, 4).includes(r.status)), "pedidos");
  const coleta = soma(status.filter((r) => r.status === st[4]), "pedidos");
  const hora = filtra(T.hora);
  const ateHora = (ev, dia) => soma(hora.filter((r) => r.evento === ev && r.data === dia && r.hora <= T.horaRef), "pedidos");
  const totDia = (ev, dia) => soma(filtra(T.series).filter((r) => r.evento === ev && r.data === dia), "pedidos");
  const ant = anteriorHistorico();
  const rotAnt = ant ? `vs. base de ${fmtDataHora(ant.quando)}` : "";
  const lt = leadSel().find((l) => l.etapa.startsWith("Total"));
  const rotHora = `vs. ontem até ${T.horaRef}h`;
  const abertos = filtra(T.pedidos).filter((p) => SIT_ABERTAS.includes(p["Situação prazo"]));
  const atrasados = abertos.filter((p) => p["Situação prazo"] === "Atrasado").length;
  const emRisco = abertos.filter((p) => p["Situação prazo"] === "Em risco").length;
  const sla7 = pctPrazo(0, 7), slaAnt = pctPrazo(7, 7);

  $("#kpis").innerHTML = [
    kpi({ rotulo: "Em operação (etapas 1–4)", valor: fmt(backlog), hero: true, det: "pedidos ainda não faturados",
      delta: ant ? { v: backlog - ant.op, bomSeSobe: false, rot: rotAnt } : null }),
    kpi({ rotulo: "Faturado no prazo · 7 dias", valor: fmtPct(sla7.pct),
      det: sla7.n ? `${fmt(sla7.ok)} de ${fmt(sla7.n)} faturados${sla7.completa ? "" : ` (desde ${fmtDiaCurto(sla7.desde)})`}` : "base ainda curta para medir o prazo",
      delta: sla7.n && slaAnt.n && slaAnt.completa ? { v: (sla7.pct - slaAnt.pct) * 100, bomSeSobe: true, rot: "vs. 7 dias anteriores",
        fmtV: (x) => `${nf1.format(x)} p.p.` } : null }),
    kpi({ rotulo: "Atrasados agora", valor: fmt(atrasados), det: `${fmt(emRisco)} em risco · ${fmt(abertos.length)} não faturados` }),
    kpi({ rotulo: "Faturado aguardando coleta", valor: fmt(coleta), det: "etapa 5",
      delta: ant ? { v: coleta - ant.col, bomSeSobe: false, rot: rotAnt } : null }),
    kpi({ rotulo: "Faturados hoje", valor: fmt(totDia("Faturados", T.hoje)),
      delta: { v: ateHora("Faturados", T.hoje) - ateHora("Faturados", T.ontem), bomSeSobe: true, rot: rotHora } }),
    kpi({ rotulo: "Expedidos hoje", valor: fmt(totDia("Expedidos", T.hoje)),
      delta: { v: ateHora("Expedidos", T.hoje) - ateHora("Expedidos", T.ontem), bomSeSobe: true, rot: rotHora } }),
  ].join("");

  // etapas por canal
  const canais = S.dash.regras.ordem_canais.filter((c) => S.filtros.canal === "TODOS" || c === S.filtros.canal);
  barrasH($("#g-etapas"), {
    cats: st,
    series: canais.map((c) => ({ nome: NOME_CANAL[c] || c, cor: CORES_CANAL[c],
      valores: st.map((s) => soma(status.filter((r) => r.Canal === c && r.status === s), "pedidos")) })),
  });

  // prazo por etapa (etapas 1–4)
  const pz = S.dash.regras.prazos_faturamento_horas || {};
  $("#g-prazo-sub").textContent = `Pedidos ainda não faturados · prazo ${Object.entries(pz).map(([c, h]) => `${NOME_CANAL[c] || c} ${h}h`).join(" · ")}`;
  if (!S.dash.pedidos_abertos) $("#g-prazo").innerHTML = `<div class="vazio">Lista de pedidos não publicada (configuração de privacidade).</div>`;
  else barrasH($("#g-prazo"), {
    cats: st.slice(0, 4),
    series: SIT_ABERTAS.map((sit) => ({ nome: sit, cor: SIT_COR[sit],
      valores: st.slice(0, 4).map((s) => abertos.filter((p) => p["Status Cockpit"] === s && p["Situação prazo"] === sit).length) })),
  });
  renderSla();
  renderMudou();

  // fluxo diário
  const ser = filtra(T.series);
  const dias = [...new Set(ser.map((r) => r.data))].sort();
  const evs = [["Cadastrados", "var(--e-cad)"], ["Faturados", "var(--e-fat)"], ["Expedidos", "var(--e-exp)"]];
  linhas($("#g-fluxo"), {
    xs: dias, rotX: fmtDiaCurto, nomeX: (d) => `${fmtDiaLongo(d)}${d === T.hoje ? ` (até ${T.horaRef}h)` : ""}`,
    series: evs.map(([e, cor]) => {
      const m = agrupa(ser.filter((r) => r.evento === e), (r) => r.data, (g) => soma(g, "pedidos"));
      return { nome: e, cor, valores: dias.map((d) => m.get(d) || 0) };
    }),
  });
  $("#g-fluxo-sub").textContent = `Pedidos por dia de cada evento, últimos ${dias.length} dias (hoje parcial, até ${T.horaRef}h)`;

  renderRitmo();

  // lead time
  const lead = leadSel();
  const maxP = Math.max(...lead.map((l) => l.p90 || 0), 1);
  $("#t-leadtime").innerHTML = `<div class="tabela-wrap"><table class="t"><thead><tr><th>Etapa</th><th class="num">Mediana</th><th class="num">90% em até</th><th class="num">Pedidos</th></tr></thead><tbody>${
    lead.map((l) => `<tr ${l.etapa.startsWith("Total") ? 'style="font-weight:600"' : ""}><td>${l.etapa}</td>
      <td class="num"><div class="barra-cel"><span>${fmtHoras(l.mediana)}</span><i style="width:${l.mediana ? Math.max(2, (l.mediana / maxP) * 90) : 0}px"></i></div></td>
      <td class="num">${fmtHoras(l.p90)}</td><td class="num">${fmt(l.n)}</td></tr>`).join("")}</tbody></table></div>`;
  const chave = leadChave();
  $("#lt-sub").textContent = `Pedidos expedidos nos últimos ${S.dash.regras.dias_leadtime} dias · ${chave === "TODOS" ? "todos os canais" : chave}`;
}

// % faturado no prazo numa janela de dias contada a partir de hoje (desloc = dias para trás)
function pctPrazo(desloc, dias) {
  const fim = new Date(Date.UTC(...T.hoje.split("-").map((x, i) => +x - (i === 1 ? 1 : 0))) - desloc * 86400e3);
  const ini = new Date(fim.getTime() - (dias - 1) * 86400e3);
  const iso = (d) => d.toISOString().slice(0, 10);
  const r = filtra(T.sla).filter((x) => x.data >= iso(ini) && x.data <= iso(fim));
  const n = soma(r, "faturados"), ok = soma(r, "no_prazo");
  const desde = S.dash.meta.sla_inicio;
  return { n, ok, pct: n ? ok / n : null, completa: !desde || iso(ini) >= desde, desde };
}
function renderSla() {
  const sla = filtra(T.sla);
  const dias = [...new Set(sla.map((r) => r.data))].sort();
  const canais = S.dash.regras.ordem_canais.filter((c) => S.filtros.canal === "TODOS" || c === S.filtros.canal);
  const serie = (c) => dias.map((d) => {
    const r = sla.filter((x) => x.Canal === c && x.data === d);
    const n = soma(r, "faturados");
    return n ? (soma(r, "no_prazo") / n) * 100 : null;
  });
  linhas($("#g-sla"), {
    xs: dias, rotX: fmtDiaCurto, nomeX: (d) => `Faturados em ${fmtDiaLongo(d)}${d === T.hoje ? ` (até ${T.horaRef}h)` : ""}`,
    formatoY: (v) => `${nf1.format(v)}%`, maxY: 100,
    series: canais.map((c) => ({ nome: NOME_CANAL[c] || c, cor: CORES_CANAL[c], valores: serie(c) })),
  });
  const pz = S.dash.regras.prazos_faturamento_horas || {};
  $("#g-sla-sub").textContent = `% dos pedidos faturados dentro do prazo · últimos ${dias.length} dias · ${canais.map((c) => `${NOME_CANAL[c]} ${pz[c]}h`).join(" · ")}`;
}

function renderMudou() {
  const c = S.dash.comparativo;
  $("#c-mudou").hidden = !c;
  if (!c) return;
  $("#mudou-sub").textContent = `Comparado com a base extraída em ${fmtDataHora(c.base_anterior)} · ${fmtHoras(c.horas)} antes desta`;
  const res = filtra(T.mudResumo);
  const abertos = filtra(T.pedidos);
  const tem = new Set(abertos.map((p) => p["Mudança"]));
  $("#mudou-chips").innerHTML = MUD.map(([k, cor, desc]) => {
    const n = soma(res.filter((r) => r["Mudança"] === k), "pedidos");
    if (!n) return "";
    const nAb = abertos.filter((p) => p["Mudança"] === k).length;
    const extra = tem.has(k) && nAb !== n ? `<small>${fmt(nAb)} ainda em aberto</small>` : "";
    const corpo = `<span class="r"><i style="background:${cor}"></i>${k}</span><b>${fmt(n)}</b><small>${desc}</small>${extra}`;
    return tem.has(k)
      ? `<button class="mud" data-mud="${k}" title="Ver estes pedidos em aberto">${corpo}</button>`
      : `<div class="mud">${corpo}</div>`;
  }).join("");
  renderTransicoes(c);
}
// Linhas = etapa na base anterior; colunas = etapa nesta base. Só pedidos que estavam em operação
// (etapas 1–5) ou que entraram; quem já estava expedido/cancelado vai para a nota abaixo da tabela.
function renderTransicoes(c) {
  const NOVO = "Novo (não estava na anterior)", FORA = "Saiu da base";
  const st = Object.keys(S.dash.regras.status_cockpit);
  const ops = S.dash.regras.status_no_acompanhamento;
  const mat = filtra(T.mudMatriz);
  const n = (a, b) => soma(mat.filter((r) => r["Status anterior"] === a && r.status === b), "pedidos");
  const de = [...ops.filter((x) => mat.some((r) => r["Status anterior"] === x)), ...(mat.some((r) => r["Status anterior"] === NOVO) ? [NOVO] : [])];
  const para = [...st.filter((x) => mat.some((r) => r.status === x && de.includes(r["Status anterior"]))), ...(mat.some((r) => r.status === FORA && de.includes(r["Status anterior"])) ? [FORA] : [])];
  const idx = (x) => st.indexOf(x);
  const curto = (x) => (x === NOVO ? "Novos" : x === FORA ? "Saiu da base" : ROT_CURTO[x] || x);
  const cls = (a, b) => {
    if (a === NOVO || b === FORA) return "";
    if (a === b) return "diag";
    if (b.startsWith("7")) return "";
    return idx(b) > idx(a) ? "avanco" : "volta";
  };
  const tip = (a, b, v) => a === NOVO ? `${fmt(v)} pedidos novos já estão em ${b}` : b === FORA ? `${fmt(v)} pedidos em ${a} não estão nesta base (cadastro antes do início da janela ou removidos)`
    : a === b ? `${fmt(v)} pedidos continuam em ${a}` : `${fmt(v)} pedidos foram de ${a} para ${b}`;
  const totL = de.map((a) => para.reduce((s, b) => s + n(a, b), 0));
  const totC = para.map((b) => de.reduce((s, a) => s + n(a, b), 0));
  const concl = ["6. Expedido", "7. Cancelado"].map((a) => [a, soma(mat.filter((r) => r["Status anterior"] === a && r.status === a), "pedidos"),
    soma(mat.filter((r) => r["Status anterior"] === a && r.status === FORA), "pedidos")]);
  $("#transicoes-ajuda").innerHTML = `Cada <b>linha</b> é a etapa do pedido na base de ${fmtDataHora(c.base_anterior)}; cada <b>coluna</b>, a etapa nesta base (${fmtDataHora(S.dash.meta.data_extracao)}).
    Na diagonal (cinza) o pedido continuou na mesma etapa; <span class="leg-avanco">à direita, avançou</span>; <span class="leg-volta">à esquerda, voltou de etapa</span>.
    A linha <b>Novos</b> mostra em que etapa já estão os pedidos que entraram desde a base anterior.`;
  $("#t-transicoes").innerHTML = `<div class="tabela-wrap"><table class="t transicoes-t"><thead><tr><th>Antes ↓ · Agora →</th>${para.map((b) => `<th class="num" title="${esc(b)}">${esc(curto(b))}</th>`).join("")}<th class="num">Total antes</th></tr></thead>
    <tbody>${de.map((a, i) => `<tr><th title="${esc(a)}">${esc(curto(a))}</th>${para.map((b) => { const v = n(a, b);
      return `<td class="num ${v ? cls(a, b) : a === b ? "diag zero" : "zero"}" ${v ? `title="${esc(tip(a, b, v))}"` : ""}>${v ? fmt(v) : "–"}</td>`; }).join("")}<td class="num tot">${fmt(totL[i])}</td></tr>`).join("")}
    <tr class="tot"><th>Total agora</th>${totC.map((v) => `<td class="num">${fmt(v)}</td>`).join("")}<td class="num">${fmt(totL.reduce((a, b) => a + b, 0))}</td></tr></tbody></table></div>
    <p class="transicoes-nota">Fora da tabela: ${concl.map(([a, fica, sai]) => `${fmt(fica + sai)} pedidos que já estavam em ${a.slice(3).toLowerCase()} (${fmt(fica)} continuam, ${fmt(sai)} saíram da base)`).join(" · ")}.</p>`;
}
$("#mudou-chips").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-mud]"); if (!b) return;
  Object.assign(S.ped, { busca: "", status: "TODOS", prazo: "TODOS", mud: b.dataset.mud, pag: 0 });
  $("#ped-busca").value = "";
  $('.abas button[data-aba="pedidos"]').click();
});

function leadChave() {
  if (S.filtros.deposito !== "TODOS") return S.filtros.deposito;
  if (S.filtros.canal !== "TODOS") return S.filtros.canal;
  return "TODOS";
}
const leadSel = () => S.dash.leadtime.filter((l) => l.chave === leadChave());
function faixasRotulos(f) {
  return [`até ${f[0]}h`, ...f.slice(1).map((v, i) => `${f[i]}–${v}h`), `acima de ${f[f.length - 1]}h`];
}
function faixaDe(h, f) { const i = f.findIndex((v) => h <= v); return i === -1 ? f.length : i; }

function renderRitmo() {
  const ev = $("#sel-ritmo").value;
  const hora = filtra(T.hora).filter((r) => r.evento === ev);
  const acum = (dia, ate) => { let a = 0; return Array.from({ length: 24 }, (_, h) => { a += soma(hora.filter((r) => r.data === dia && r.hora === h), "pedidos"); return h <= ate ? a : null; }); };
  linhas($("#g-ritmo"), {
    xs: Array.from({ length: 24 }, (_, h) => h), rotX: (h) => `${h}h`, nomeX: (h) => `Até ${h}h59`,
    series: [
      { nome: `Hoje (${fmtDiaCurto(T.hoje)})`, cor: "var(--r-hoje)", valores: acum(T.hoje, T.horaRef) },
      { nome: `Ontem (${fmtDiaCurto(T.ontem)})`, cor: "var(--r-ontem)", valores: acum(T.ontem, 23) },
    ],
  });
}
$("#sel-ritmo").onchange = () => S.dash && renderRitmo();

// ============================================================ ACOMPANHAMENTO GERAL (dinâmicas)
// modo "cockpit" = colunas pelas etapas do Cockpit; "wms" = pelos status do Senior WMS
function colunasWms() {
  const etapas = S.dash.regras.status_no_acompanhamento;
  const tot = {};
  T.acompWms.forEach((r) => { tot[r.status_wms] = (tot[r.status_wms] || 0) + r.pedidos; });
  const et = {}; T.acompWms.forEach((r) => { et[r.status_wms] = r.status; });
  return Object.keys(tot).sort((a, b) => etapas.indexOf(et[a]) - etapas.indexOf(et[b]) || tot[b] - tot[a] || a.localeCompare(b))
    .map((w) => ({ w, etapa: String(et[w]).split(".")[0] }));
}
function dadosPivot(canal, modo = "cockpit") {
  const wms = modo === "wms";
  const cols = wms ? colunasWms() : null;
  const st = wms ? cols.map((c) => c.w) : S.dash.regras.status_no_acompanhamento;
  const chave = wms ? "status_wms" : "status";
  const rows = (wms ? T.acompWms : T.acomp).filter((r) => r.Canal === canal &&
    (S.filtros.centro === "TODOS" || r.Centro === S.filtros.centro) &&
    (S.filtros.deposito === "TODOS" || r["Depósito"] === S.filtros.deposito));
  const dias = [...new Set(rows.map((r) => r.data))].sort();
  const m = {};
  rows.forEach((r) => { m[r.data] ??= {}; m[r.data][r[chave]] = (m[r.data][r[chave]] || 0) + r.pedidos; });
  const linhas = dias.map((d) => ({ d, v: st.map((s) => m[d][s] || 0) }));
  const totCol = st.map((_, i) => linhas.reduce((a, l) => a + l.v[i], 0));
  const deps = [...new Set(rows.map((r) => r["Depósito"]))].sort();
  const etapas = wms ? cols.map((c) => c.etapa) : null;
  return { st, etapas, linhas, totCol, total: totCol.reduce((a, b) => a + b, 0), deps, modo };
}

function renderAcomp() { renderPivots($("#pivots"), "cockpit"); renderPlano(); }

// ============================================================ PLANO DE AÇÃO
const ehCorte = (p) => /CORTE/.test(String(p["Status WMS"] || "").toUpperCase());
const DONO_ETAPA = {
  "1": ["Planejamento / gerar onda", "liberar ondas e tratar cortes"],
  "2": ["Separação", "concluir a separação das ondas abertas"],
  "3": ["Conferência", "conferir e embalar o que já foi separado"],
  "4": ["Faturamento", "emitir as notas do que já foi conferido"],
};
const COL_ETAPA = { "1": "Cadastrada em", "2": "Onda Gerada em", "3": "Separado em", "4": "Conferido em" };
// Previsão: o pedido sai da etapa em que está e leva o tempo típico (p75 dos faturados recentes do canal) até faturar.
function preve(p, ref) {
  const e = String(p["Status Cockpit"]).slice(0, 1);
  const ts = p[COL_ETAPA[e]] || p["Cadastrada em"];
  const m = T.ateFat.find((r) => r.Canal === p.Canal && String(r.etapa) === e);
  if (!ts || !m || !p["Limite prazo"]) return null;
  const fim = dtBR(ts).getTime() + m.p75 * 3600e3;
  return { fim: Math.max(fim, ref), folga: (dtBR(p["Limite prazo"]).getTime() - Math.max(fim, ref)) / 3600e3, n: m.n };
}
function dadosPlano(canal) {
  const ref = dtBR(S.dash.meta.data_extracao).getTime();
  const peds = filtra(T.pedidos).filter((p) => p.Canal === canal && /^[1-4]\./.test(p["Status Cockpit"]));
  peds.forEach((p) => { p._prev = preve(p, ref); });
  const atras = peds.filter((p) => p["Situação prazo"] === "Atrasado");
  const salv = peds.filter((p) => p["Situação prazo"] !== "Atrasado");
  const vaiEstourar = salv.filter((p) => p._prev && p._prev.folga < 0);
  const vence12 = salv.filter((p) => p.limite != null && p.limite <= 12);
  const cortes = filtra(T.pedidos).filter((p) => p.Canal === canal && ehCorte(p));
  const porEtapa = ["1", "2", "3", "4"].map((e) => {
    const l = peds.filter((p) => p["Status Cockpit"].startsWith(e + "."));
    const at = l.filter((p) => p["Situação prazo"] === "Atrasado").length;
    const par = l.map((p) => p.parado).sort((a, b) => a - b);
    return { e, n: l.length, at, risco: l.filter((p) => p._prev && p._prev.folga < 0 && p["Situação prazo"] !== "Atrasado").length, parMed: par.length ? par[Math.floor(par.length / 2)] : null };
  });
  const gargalo = [...porEtapa].sort((a, b) => (b.at + b.risco) - (a.at + a.risco))[0];
  // fila: primeiro os que ainda dá para salvar (menor folga prevista), depois cortes, depois atrasados mais antigos
  const fila = [...vaiEstourar].sort((a, b) => a._prev.folga - b._prev.folga).slice(0, 8);
  const s7 = pctPrazoCanal(canal, 0, 7), s7a = pctPrazoCanal(canal, 7, 7);
  return { canal, peds, atras, salv, vaiEstourar, vence12, cortes, porEtapa, gargalo, fila, s7, s7a,
    prazo: (S.dash.regras.prazos_faturamento_horas || {})[canal] };
}
function pctPrazoCanal(canal, desloc, dias) {
  const fim = new Date(Date.UTC(...T.hoje.split("-").map((x, i) => +x - (i === 1 ? 1 : 0))) - desloc * 86400e3);
  const ini = new Date(fim.getTime() - (dias - 1) * 86400e3), iso = (d) => d.toISOString().slice(0, 10);
  const r = filtra(T.sla).filter((x) => x.Canal === canal && x.data >= iso(ini) && x.data <= iso(fim));
  const n = soma(r, "faturados");
  return n ? soma(r, "no_prazo") / n : null;
}
function textoPlano(d) {
  const nome = NOME_CANAL[d.canal] || d.canal, linhas = [];
  const pct = (v) => (v == null ? "–" : `${nf1.format(v * 100)}%`);
  const tend = d.s7 != null && d.s7a != null ? ` (${d.s7 >= d.s7a ? "▲" : "▼"} ${nf1.format(Math.abs(d.s7 - d.s7a) * 100)} p.p. vs. semana anterior)` : "";
  linhas.push({ t: "Situação", x: `${fmt(d.peds.length)} pedidos ainda não faturados; ${fmt(d.atras.length)} já passaram do prazo de ${d.prazo}h. Faturado no prazo nos últimos 7 dias: ${pct(d.s7)}${tend}.` });
  const tot = T.ateFat.find((r) => r.Canal === d.canal && String(r.etapa) === "1");
  const lt = (S.dash.leadtime || []).filter((l) => l.chave === d.canal && ["Cadastro → Onda", "Onda → Separado", "Separado → Conferido", "Conferido → Faturado"].includes(l.etapa) && l.mediana != null);
  if (tot && lt.length) {
    const soma4 = lt.reduce((a, l) => a + l.mediana, 0), maior = [...lt].sort((a, b) => b.mediana - a.mediana)[0];
    const cabe = tot.p50 <= d.prazo;
    linhas.push({ t: "Diagnóstico", x: `Nos últimos 14 dias, metade dos pedidos levou até ${fmtHoras(tot.p50)} do cadastro ao faturamento e 1 em cada 4 passou de ${fmtHoras(tot.p75)} (prazo: ${d.prazo}h). ${cabe ? "O processo comporta o prazo; os atrasos vêm da cauda de pedidos que ficam parados." : "O fluxo típico já é maior que o prazo: sem mudar o processo, o canal não chega ao SLA só com mutirão."} O maior tempo está em ${maior.etapa} (mediana ${fmtHoras(maior.mediana)}, ${nf1.format((maior.mediana / soma4) * 100)}% do caminho): é a etapa onde ganhar tempo mais aproxima o canal do prazo.` });
  }
  if (d.vaiEstourar.length) linhas.push({ p: 1, t: "Salvar o SLA de hoje", x: `${fmt(d.vaiEstourar.length)} pedidos ainda estão no prazo, mas pelo ritmo histórico do canal vão estourar. São eles que movem o indicador: priorizar a fila abaixo, começando pelos de menor folga.${d.vence12.length ? ` ${fmt(d.vence12.length)} vencem nas próximas 12h.` : ""}` });
  if (d.cortes.length) {
    const atC = d.cortes.filter((p) => p["Situação prazo"] === "Atrasado").length;
    const velho = Math.max(...d.cortes.map((p) => p.idade));
    linhas.push({ p: 2, t: "Tratar os cortes", x: `${fmt(d.cortes.length)} pedidos com corte no WMS (${fmt(atC)} já atrasados, o mais antigo há ${fmtHoras(velho)}). Corte trava o pedido até alguém decidir: repor/remanejar o estoque e liberar, ou cancelar e reprocessar. Cobrar de Planejamento/Inventário um retorno por pedido.` });
  }
  if (d.gargalo && d.gargalo.at + d.gargalo.risco > 0) {
    const [dono, acao] = DONO_ETAPA[d.gargalo.e];
    linhas.push({ p: 3, t: `Gargalo: ${ROT_CURTO[S.dash.regras.status_no_acompanhamento[+d.gargalo.e - 1]] || "etapa " + d.gargalo.e}`, x: `É a etapa com mais pedidos atrasados ou previstos para atrasar (${fmt(d.gargalo.at)} atrasados + ${fmt(d.gargalo.risco)} em rota de atraso, de ${fmt(d.gargalo.n)}). Parados em média ${d.gargalo.parMed != null ? fmtHoras(d.gargalo.parMed) : "–"} sem movimento. Responsável: ${dono} — ${acao}.` });
  }
  if (d.atras.length) {
    const velhos = [...d.atras].sort((a, b) => b.idade - a.idade);
    linhas.push({ p: 4, t: "Zerar o backlog atrasado", x: `${fmt(d.atras.length)} pedidos já fora do prazo, o mais antigo com ${fmtHoras(velhos[0].idade)}. Não recuperam o SLA, mas seguram estoque e geram reclamação: definir um mutirão por idade, do mais antigo para o mais novo, sem tirar gente da fila do item 1.` });
  }
  let k = 0; linhas.forEach((l) => { if (l.p) l.p = ++k; });
  return linhas;
}
function renderPlano() {
  if (!S.dash.pedidos_abertos) { $("#planos").innerHTML = ""; return; }
  const canais = S.dash.regras.ordem_canais.filter((c) => S.filtros.canal === "TODOS" || c === S.filtros.canal);
  $("#planos").innerHTML = canais.map((c) => {
    const d = dadosPlano(c), itens = textoPlano(d);
    S.planos ??= {}; S.planos[c] = { d, itens };
    const fila = d.fila.length ? `<div class="tabela-wrap"><table class="t plano-fila"><thead><tr><th>Pedido</th><th>Etapa · status WMS</th><th class="num">Vence em</th><th class="num">Previsão de faturar</th></tr></thead><tbody>
      ${d.fila.map((p, i) => `<tr class="clicavel" data-pf="${c}|${i}" tabindex="0"><td>${esc(p["Pedido de Venda"])}</td><td>${esc(ROT_CURTO[p["Status Cockpit"]] || p["Status Cockpit"])} · ${esc(p["Status WMS"])}</td>
        <td class="num">${fmtHoras(Math.max(p.limite, 0))}</td><td class="num"><span class="alerta">${fmtHoras(-p._prev.folga)} depois do prazo</span></td></tr>`).join("")}</tbody></table></div>` : "";
    return `<article class="plano-card" style="--cor:${CORES_CANAL[c]}">
      <header><h3>${esc(NOME_CANAL[c] || c)} <small>prazo ${d.prazo}h do cadastro ao faturamento</small></h3>
        <div style="display:flex;gap:6px"><button class="btn" data-plano="${c}">Copiar plano</button>${d.cortes.length ? `<button class="btn" data-cortes="${c}">Ver ${fmt(d.cortes.length)} cortes</button>` : ""}</div></header>
      <ol class="plano-itens">${itens.map((l) => `<li class="${l.p ? "p" + l.p : "sit"}"><b>${l.p ? `Prioridade ${l.p} · ` : ""}${esc(l.t)}</b><span>${esc(l.x)}</span></li>`).join("")}</ol>
      ${fila ? `<h4>Fila para salvar o prazo (os ${d.fila.length} de menor folga)</h4>${fila}` : ""}
    </article>`;
  }).join("");
  const ateTxt = T.ateFat.length ? "" : " Esta base ainda não tem o histórico de tempo até faturar; a previsão aparece na próxima base publicada.";
  $("#plano-metodo").innerHTML = `<p>Para cada pedido ainda não faturado, o painel pega a etapa em que ele está e soma o tempo que <b>75% dos pedidos do mesmo canal</b> levaram dessa etapa até o faturamento nos últimos 14 dias. Se essa previsão passa do limite do prazo, o pedido entra em "rota de atraso".${ateTxt}</p>
    <p>A ordem das prioridades segue o impacto no indicador: (1) pedidos que ainda estão no prazo mas vão estourar, porque são os únicos que ainda contam a favor do SLA; (2) cortes, porque travam o pedido até uma decisão; (3) a etapa com mais atrasos, para cobrar o responsável; (4) o backlog já atrasado, do mais antigo para o mais novo.</p>
    <p>Cortes = status WMS com "CORTE" (COM CORTE, GERADO/GERADA COM CORTE). Os números respeitam os filtros de canal, centro e depósito no topo.</p>`;
}
$("#planos").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-plano]");
  if (b) {
    const { d, itens } = S.planos[b.dataset.plano];
    const txt = [`*Plano de ação · ${NOME_CANAL[d.canal] || d.canal}* — base de ${fmtDataHora(S.dash.meta.data_extracao)}`,
      ...itens.map((l) => `${l.p ? `${l.p}) *${l.t}*` : `*${l.t}*`}: ${l.x}`),
      ...(d.fila.length ? ["", "*Fila para salvar o prazo:*", ...d.fila.map((p) => `• ${p["Pedido de Venda"]} — ${ROT_CURTO[p["Status Cockpit"]] || p["Status Cockpit"]} (${p["Status WMS"]}), vence em ${fmtHoras(Math.max(p.limite, 0))}`)] : [])].join("\n");
    navigator.clipboard.writeText(txt).then(() => toast("Plano copiado. Cole no WhatsApp ou e-mail do time."), () => toast("Não foi possível copiar."));
    return;
  }
  const bc = e.target.closest("button[data-cortes]");
  if (bc) {
    S.filtros = { canal: bc.dataset.cortes, centro: S.filtros.centro, deposito: S.filtros.deposito };
    Object.assign(S.ped, { busca: "", status: "TODOS", prazo: "TODOS", mud: "TODOS", transp: "TODOS", wms: "TODOS", corte: true, pag: 0 });
    montaFiltros(); $('.abas button[data-aba="pedidos"]').click(); return;
  }
  const tr = e.target.closest("tr[data-pf]");
  if (tr) { const [c, i] = tr.dataset.pf.split("|"); abrePedido(S.planos[c].d.fila[+i]); }
});
function renderWms() {
  if (!T.acompWms.length) { $("#pivots-wms").innerHTML = `<div class="vazio">Esta base foi publicada antes da dinâmica por status do WMS. Ela aparece na próxima base publicada.</div>`; return; }
  renderPivots($("#pivots-wms"), "wms");
}
function renderPivots(cont, modo) {
  const canais = S.dash.regras.ordem_canais.filter((c) => S.filtros.canal === "TODOS" || c === S.filtros.canal);
  const cab = `DATA ${fmtDiaLongo(T.hoje)}`;
  cont.innerHTML = canais.map((c) => {
    const p = dadosPivot(c, modo);
    const maxCel = Math.max(1, ...p.linhas.flatMap((l) => l.v));
    const heat = (v) => (v ? `style="background: rgba(var(--heat), ${(0.06 + 0.32 * (v / maxCel)).toFixed(3)})"` : "");
    const th = (s, i) => p.etapas ? `<th class="th-wms"><small>etapa ${p.etapas[i]}</small>${esc(s)}</th>` : `<th>${s}</th>`;
    return `<section class="pivot" data-canal="${c}" data-modo="${modo}">
      <div class="pivot-titulo"><h2>${c}<span class="total">${fmt(p.total)} em aberto</span></h2>
        <div style="display:flex;gap:6px">
          <button class="btn" data-tabela="${c}" aria-label="Copiar a dinâmica de ${c} como tabela"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="1.5"/><path d="M3 8h14M3 12h14M8 4v12"/></svg>Copiar tabela</button>
          <button class="btn so-desktop" data-copiar="${c}">Copiar imagem</button>
          <button class="btn" data-png="${c}" aria-label="Baixar imagem de ${c}">PNG</button>
        </div></div>
      ${p.linhas.length ? `<div class="tabela-wrap"><table>
        <thead><tr><th>${cab}</th>${p.st.map(th).join("")}<th>Total Geral</th></tr></thead>
        <tbody>${p.linhas.map((l) => `<tr><td>${fmtDiaCurto(l.d)}</td>${l.v.map((v) => `<td class="cel" ${heat(v)}>${v ? fmt(v) : ""}</td>`).join("")}<td class="tot">${fmt(l.v.reduce((a, b) => a + b, 0))}</td></tr>`).join("")}
        <tr class="tot"><td>Total Geral</td>${p.totCol.map((v) => `<td>${fmt(v)}</td>`).join("")}<td>${fmt(p.total)}</td></tr></tbody>
      </table></div>` : `<div class="vazio">Nenhum pedido em aberto neste canal.</div>`}
      <div class="pivot-rodape">Depósitos: ${p.deps.join(", ") || "–"} · data = ${S.dash.regras.coluna_data_acompanhamento || "Cadastrada em"} · base extraída em ${fmtDataHora(S.dash.meta.data_extracao)}</div>
    </section>`;
  }).join("");
}

// dinâmica como tabela (TSV + HTML) para colar no Excel
async function copiaTabela(canal, modo) {
  const p = dadosPivot(canal, modo);
  const dataBR = (d) => d.split("-").reverse().join("/");
  const cab = ["DATA", ...p.st, "Total Geral"];
  const linhas = p.linhas.map((l) => [dataBR(l.d), ...l.v.map((v) => (v ? String(v) : "")), String(l.v.reduce((a, b) => a + b, 0))]);
  const tot = ["Total Geral", ...p.totCol.map(String), String(p.total)];
  await copiaMatriz([cab, ...linhas, tot], `${canal}${modo === "wms" ? " · status WMS" : ""} · base ${fmtDataHora(S.dash.meta.data_extracao)}`,
    `Tabela de ${NOME_CANAL[canal] || canal} copiada. Cole no Excel (Ctrl+V).`, `dinamica-${canal.toLowerCase()}.csv`);
}
// copia uma matriz (1ª linha = cabeçalho, última = total) como TSV + HTML; sem permissão, baixa em CSV
async function copiaMatriz(todas, legendaTab, msgOk, nomeCsv) {
  const tsv = todas.map((r) => r.join("\t")).join("\r\n");
  const html = `<table><caption>${esc(legendaTab)}</caption>${todas.map((r, i) =>
    `<tr>${r.map((c, j) => (i === 0 || i === todas.length - 1 ? `<th>${esc(c)}</th>` : j ? `<td>${esc(c)}</td>` : `<td>${esc(c)}</td>`)).join("")}</tr>`).join("")}</table>`;
  try {
    if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([tsv], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
    else await navigator.clipboard.writeText(tsv);
    toast(msgOk);
  } catch {
    try { await navigator.clipboard.writeText(tsv); toast("Tabela copiada. Cole no Excel (Ctrl+V)."); }
    catch { baixa(new Blob(["\ufeff" + todas.map((r) => r.join(";")).join("\r\n")], { type: "text/csv" }), nomeCsv); toast("Seu navegador não permitiu copiar; a tabela foi baixada em CSV."); }
  }
}

// desenha a dinâmica em canvas (para colar no WhatsApp)
function canvasPivot(canal, modo = "cockpit") {
  const p = dadosPivot(canal, modo);
  const esc2 = 2, fonte = '13px "Fira Sans", "Segoe UI", system-ui, sans-serif', fonteB = 'bold 13px "Fira Sans", "Segoe UI", system-ui, sans-serif';
  const cab = [`DATA ${fmtDiaLongo(T.hoje)}`, ...p.st, "Total Geral"];
  const corpo = p.linhas.map((l) => [fmtDiaCurto(l.d), ...l.v.map((v) => (v ? fmt(v) : "")), fmt(l.v.reduce((a, b) => a + b, 0))]);
  const total = ["Total Geral", ...p.totCol.map(fmt), fmt(p.total)];
  const c = document.createElement("canvas"), x = c.getContext("2d");
  x.font = 'bold 11.5px "Fira Sans", "Segoe UI", system-ui, sans-serif';
  const larg = cab.map((h, i) => Math.max(i === 0 ? 110 : 70, x.measureText(h).width + 22));
  const W = larg.reduce((a, b) => a + b, 0), hT = 40, hC = 30, hL = 26;
  const H = hT + hC + (corpo.length + 1) * hL + 24;
  c.width = W * esc2; c.height = H * esc2; x.scale(esc2, esc2);
  x.fillStyle = "#ffffff"; x.fillRect(0, 0, W, H);
  const gr = x.createLinearGradient(0, 0, W, hT);
  gr.addColorStop(0, "#0A2F6E"); gr.addColorStop(.58, "#1857C8"); gr.addColorStop(1, "#2FA4E7");
  x.fillStyle = gr; x.fillRect(0, 0, W, hT);
  x.fillStyle = "#fff"; x.font = 'bold 18px "Fira Sans", "Segoe UI", system-ui, sans-serif'; x.textAlign = "center"; x.textBaseline = "middle";
  x.fillText(modo === "wms" ? `${canal} · status WMS` : canal, W / 2, hT / 2);
  x.fillStyle = "#123F96"; x.fillRect(0, hT, W, hC);
  x.fillStyle = "#fff"; x.font = 'bold 11.5px "Fira Sans", "Segoe UI", system-ui, sans-serif';
  let cx = 0; cab.forEach((h, i) => { x.fillText(h, cx + larg[i] / 2, hT + hC / 2); cx += larg[i]; });
  const linha = (vals, y, bold, zebra) => {
    if (zebra) { x.fillStyle = "#F1F6FD"; x.fillRect(0, y, W, hL); }
    x.fillStyle = "#1b1b1b"; x.font = bold ? fonteB : fonte;
    let xx = 0; vals.forEach((v, i) => { x.textAlign = i === 0 ? "left" : "center"; x.fillText(v, i === 0 ? xx + 10 : xx + larg[i] / 2, y + hL / 2); xx += larg[i]; });
    x.strokeStyle = "#dfe5e8"; x.beginPath(); x.moveTo(0, y + hL - 0.5); x.lineTo(W, y + hL - 0.5); x.stroke();
  };
  corpo.forEach((r, i) => linha(r, hT + hC + i * hL, false, i % 2 === 1));
  const yT = hT + hC + corpo.length * hL;
  x.fillStyle = "#1857C8"; x.fillRect(0, yT, W, 2);
  linha(total, yT + 1, true, false);
  x.fillStyle = "#6b6b6b"; x.font = '11px "Fira Sans", "Segoe UI", system-ui, sans-serif'; x.textAlign = "left";
  x.fillText(`Base Senior WMS extraída em ${fmtDataHora(S.dash.meta.data_extracao)} · Cockpit Logístico`, 10, H - 11);
  return c;
}
const blobDe = (c) => new Promise((r) => c.toBlob(r, "image/png"));
function baixa(blob, nome) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nome;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const nomeImg = (c) => `${c.replace(/\W+/g, "_")}_${T.hoje}_${pad(T.horaRef)}h.png`;
const cliquePivot = async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const modo = b.closest(".pivot")?.dataset.modo || "cockpit";
  const nome = (c) => (modo === "wms" ? nomeImg(c).replace(".png", "-status-wms.png") : nomeImg(c));
  if (b.dataset.tabela) return copiaTabela(b.dataset.tabela, modo);
  if (b.dataset.png) baixa(await blobDe(canvasPivot(b.dataset.png, modo)), nome(b.dataset.png));
  if (b.dataset.copiar) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blobDe(canvasPivot(b.dataset.copiar, modo)) })]);
      toast("Imagem copiada. É só colar (Ctrl+V) no WhatsApp.");
    } catch { baixa(await blobDe(canvasPivot(b.dataset.copiar, modo)), nome(b.dataset.copiar)); toast("Seu navegador não permitiu copiar; a imagem foi baixada."); }
  }
};
$("#pivots").addEventListener("click", cliquePivot);
$("#pivots-wms").addEventListener("click", cliquePivot);
$("#btn-png-todos").onclick = async () => {
  for (const c of S.dash.regras.ordem_canais.filter((c) => S.filtros.canal === "TODOS" || c === S.filtros.canal)) {
    baixa(await blobDe(canvasPivot(c)), nomeImg(c)); await new Promise((r) => setTimeout(r, 350));
  }
};
$("#btn-msg").onclick = async () => {
  const linhasMsg = S.dash.regras.ordem_canais.map((c) => {
    const p = dadosPivot(c);
    return `*${NOME_CANAL[c] || c}*: ${fmt(p.total)} em aberto (${p.st.map((s, i) => `${s.split(" ")[0]} ${fmt(p.totCol[i])}`).join(" · ")})`;
  });
  const txt = `Segue status do acompanhamento geral — base de ${fmtDataHora(S.dash.meta.data_extracao)}\n\n${linhasMsg.join("\n")}\n\nPainel: ${location.href.split("#")[0]}`;
  await navigator.clipboard.writeText(txt);
  toast("Mensagem copiada para colar no WhatsApp.");
};

// ============================================================ TRANSPORTADORAS
function renderTransp() {
  $$("#transp-sub button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.sub === S.sub));
  $("#transp-desempenho").hidden = S.sub !== "desempenho";
  $("#transp-cubagem").hidden = S.sub !== "cubagem";
  if (S.sub === "cubagem") return renderCubagem();
  const rows = filtra(T.transp);
  const por = agrupa(rows, (r) => r.Transportadora || "(sem transportadora)", (g) => ({
    aguard: soma(g, "aguardando_coleta"), vol: soma(g, "volumes"),
    espMax: Math.max(0, ...g.map((r) => r.espera_max_h || 0)),
    espMed: soma(g, "aguardando_coleta") ? g.reduce((a, r) => a + (r.espera_media_h || 0) * (r.aguardando_coleta || 0), 0) / soma(g, "aguardando_coleta") : null,
    exp7: soma(g, "expedidos_7d"), vol7: soma(g, "volumes_7d"),
    med: (() => { const t = soma(g, "expedidos_7d"); return t ? g.reduce((a, r) => a + (r.fat_exp_mediana_h || 0) * (r.expedidos_7d || 0), 0) / t : null; })(),
  }));
  const lista = [...por].map(([nome, v]) => ({ nome, ...v })).sort((a, b) => b.aguard - a.aguard || b.exp7 - a.exp7);
  const comFila = lista.filter((l) => l.aguard > 0);
  barrasH($("#g-transp"), { cats: comFila.map((l) => l.nome), series: [{ nome: "Aguardando coleta", cor: "var(--a2)", valores: comFila.map((l) => l.aguard) }], unidade: "Aguardando coleta",
    aoClicar: (nome) => abrePedidosDe(nome, "5. Faturado") });
  const maxA = Math.max(1, ...lista.map((l) => l.aguard));
  $("#t-transp").innerHTML = `<div class="tabela-wrap"><table class="t"><thead><tr>
    <th>Transportadora</th><th class="num">Aguardando coleta</th><th class="num">Volumes</th><th class="num">Espera média</th><th class="num">Maior espera</th>
    <th class="num">Expedidos 7d</th><th class="num">Volumes 7d</th><th class="num">Faturado → expedido (mediana)</th></tr></thead><tbody>
    ${lista.map((l) => `<tr class="clicavel" tabindex="0" data-transp="${esc(l.nome)}" title="Ver os pedidos em aberto desta transportadora"><td>${esc(l.nome)}</td>
      <td class="num"><div class="barra-cel"><span>${fmt(l.aguard)}</span><i style="width:${(l.aguard / maxA) * 80}px"></i></div></td>
      <td class="num">${fmt(l.vol)}</td><td class="num">${fmtHoras(l.espMed)}</td>
      <td class="num">${l.aguard ? statusEspera(l.espMax) : "–"}</td>
      <td class="num">${fmt(l.exp7)}</td><td class="num">${fmt(l.vol7)}</td><td class="num">${fmtHoras(l.med)}</td></tr>`).join("")}
    </tbody></table></div>`;
  renderTmix();
}
// Transportadora × canal/centro: todos os pedidos da base; clique abre os pedidos em aberto
function renderTmix() {
  const rows = filtra(T.tmix);
  if (!T.tmix.length) { $("#t-tmix").innerHTML = `<div class="vazio">Disponível a partir da próxima base publicada.</div>`; return; }
  const chave = (r) => `${r.Canal}|${r.Centro}`;
  const colunas = [...new Set(rows.map(chave))].sort((a, b) => {
    const [ca, xa] = a.split("|"), [cb, xb] = b.split("|"), o = S.dash.regras.ordem_canais;
    return o.indexOf(ca) - o.indexOf(cb) || xa.localeCompare(xb);
  });
  const transps = [...new Set(rows.map((r) => r.Transportadora || "(sem transportadora)"))];
  const val = (t, k, campo) => soma(rows.filter((r) => (r.Transportadora || "(sem transportadora)") === t && chave(r) === k), campo);
  const totT = Object.fromEntries(transps.map((t) => [t, soma(rows.filter((r) => (r.Transportadora || "(sem transportadora)") === t), "pedidos")]));
  transps.sort((a, b) => totT[b] - totT[a]);
  const totK = Object.fromEntries(colunas.map((k) => [k, soma(rows.filter((r) => chave(r) === k), "pedidos")]));
  $("#tmix-sub").textContent = `Pedidos desta base por canal e centro (o número menor é quantos ainda estão em aberto). O canal vem do depósito; o mesmo centro pode atender mais de um canal. Fatias abaixo de 1% da coluna ficam destacadas para conferência.`;
  $("#t-tmix").innerHTML = `<div class="tabela-wrap"><table class="t tmix"><thead><tr><th>Transportadora</th>${colunas.map((k) => { const [c, x] = k.split("|");
    return `<th class="num"><small>${esc(NOME_CANAL[c] || c)}</small>${esc(x)}</th>`; }).join("")}<th class="num">Total</th></tr></thead><tbody>
    ${transps.map((t) => `<tr><td>${esc(t)}</td>${colunas.map((k) => { const v = val(t, k, "pedidos"), ab = val(t, k, "abertos");
      if (!v) return `<td class="num zero">–</td>`;
      const pct = totK[k] ? v / totK[k] : 0, [c, x] = k.split("|");
      return `<td class="num ${pct < 0.01 ? "raro" : ""}" ${ab ? `data-t="${esc(t)}" data-c="${c}" data-x="${esc(x)}" tabindex="0" role="button"` : ""}
        title="${esc(t)} · ${esc(NOME_CANAL[c] || c)} ${esc(x)}: ${fmt(v)} pedidos (${nf1.format(pct * 100)}% da coluna), ${fmt(ab)} em aberto">${fmt(v)}${ab ? `<small>${fmt(ab)}</small>` : ""}</td>`; }).join("")}
      <td class="num tot">${fmt(totT[t])}</td></tr>`).join("")}</tbody></table></div>`;
}
function abrePedidosDe(transp, etapa = "TODOS", canal = null, centro = null) {
  if (canal) S.filtros = { canal, centro: centro || "TODOS", deposito: "TODOS" };
  Object.assign(S.ped, { busca: "", status: etapa, prazo: "TODOS", mud: "TODOS", transp, wms: "TODOS", corte: false, pag: 0 });
  $("#ped-busca").value = "";
  montaFiltros();
  $('.abas button[data-aba="pedidos"]').click();
}
$("#t-transp").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-transp]"); if (tr) abrePedidosDe(tr.dataset.transp); });
$("#t-transp").addEventListener("keydown", (e) => { const tr = e.target.closest("tr[data-transp]"); if (tr && e.key === "Enter") abrePedidosDe(tr.dataset.transp); });
$("#t-tmix").addEventListener("click", (e) => { const td = e.target.closest("td[data-t]"); if (td) abrePedidosDe(td.dataset.t, "TODOS", td.dataset.c, td.dataset.x); });
function statusEspera(h) {
  const [cor, rot] = h > 48 ? ["var(--critical)", "crítico"] : h > 24 ? ["var(--serious)", "atenção"] : ["var(--good)", "ok"];
  return `<span class="pill" title="${rot}"><i style="background:${cor}"></i>${fmtHoras(h)}</span>`;
}

// ============================================================ CUBAGEM POR TRANSPORTADORA (m³)
// Duas visões: "cruzado" (m³ dos pedidos em aberto da base principal, por transportadora e etapa) e
// "bruto" (soma direta do arquivo de cubagem, igual à tabela que o time monta à mão).
const CUB = { modo: "cruzado", status: "TODOS", ord: "m3", dir: -1, copia: null };
const fmtM3 = (v) => {
  const d = S.cub?.meta.casas_decimais ?? 3;
  return v == null || isNaN(v) ? "–" : v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
};
function dadosCub() {
  const c = S.cub;
  let l;
  if (CUB.modo === "bruto") l = objs(c.bruto).map((r) => ({ nome: r.Transportadora, ped: r.linhas, sem: null, m3: r.m3 }));
  else {
    if (!c.cruzado) return null;
    const rows = filtra(objs(c.cruzado)).filter((r) => CUB.status === "TODOS" || r["Status Cockpit"] === CUB.status);
    l = [...agrupa(rows, (r) => r.Transportadora, (g) => ({ ped: soma(g, "pedidos"), sem: soma(g, "pedidos") - soma(g, "com_cubagem"), m3: soma(g, "m3") }))]
      .map(([nome, v]) => ({ nome, ...v }));
  }
  const k = CUB.ord;
  l.sort((a, b) => (k === "nome" ? a.nome.localeCompare(b.nome, "pt-BR") : (a[k] ?? -1) - (b[k] ?? -1)) * CUB.dir || a.nome.localeCompare(b.nome, "pt-BR"));
  return { l, ped: soma(l, "ped"), sem: CUB.modo === "bruto" ? null : soma(l, "sem"), m3: soma(l, "m3") };
}
function renderCubagem() {
  const c = S.cub, cont = $("#t-cub");
  $("#cub-ctrl").hidden = !c;
  if (!c) {
    $("#cub-sub").textContent = "";
    $("#cub-cobertura").innerHTML = "";
    CUB.copia = null;
    cont.innerHTML = `<div class="vazio">Ainda não há base de cubagem.<br>Importe a exportação <b>Acompanhamento Saída por Nota Fiscal</b> do Senior WMS${MODO_CONSULTA() ? " (peça a quem atualiza o painel no computador)" : " com <b>Importar base</b> ou arrastando o arquivo"}. Ela é reconhecida pela coluna <b>Cubagem (m³)</b> e basta ser importada cerca de 1 vez por dia.</div>`;
    return;
  }
  const m = c.meta, cruz = CUB.modo === "cruzado";
  $$("#cub-modo button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.modo === CUB.modo));
  const st = S.dash.regras.status_no_acompanhamento;
  if (!st.includes(CUB.status)) CUB.status = "TODOS";
  $("#cub-status").hidden = !cruz;
  $("#cub-status").innerHTML = `<option value="TODOS">Todas as etapas (1 a 5)</option>` + st.map((x) => `<option ${x === CUB.status ? "selected" : ""}>${esc(x)}</option>`).join("");
  $("#cub-sub").textContent = `Cubagem extraída em ${fmtDataHora(m.data_extracao)}${m.principal ? ` · cruzada com a base principal de ${fmtDataHora(m.principal.data_extracao)}` : ""}`;

  const notas = [];
  const d = dadosCub();
  if (cruz && d) {
    const cob = c.cobertura, rows = filtra(objs(c.cruzado)).filter((r) => CUB.status === "TODOS" || r["Status Cockpit"] === CUB.status);
    const n = soma(rows, "pedidos"), ok = soma(rows, "com_cubagem"), pct = n ? ok / n : null;
    const baixa = pct != null && pct < (m.cobertura_minima_pct ?? 0.9);
    notas.push(`<span class="${baixa || n - ok ? "aviso" : ""}"><b>${fmt(ok)}</b> de <b>${fmt(n)}</b> pedidos em aberto têm cubagem${pct != null ? ` (${fmtPct(pct)})` : ""}.${n - ok ? ` Os outros <b>${fmt(n - ok)}</b> não estão na base de cubagem: o total em m³ está incompleto.` : ""}</span>`);
    if (cob) {
      const sp = cob.cubagem_sem_pedido;
      notas.push(`Na outra ponta, ${fmt(sp.linhas)} notas da cubagem (${fmtM3(sp.m3)} m³) não têm pedido em aberto na base principal (já expedidas, canceladas, de outro depósito ou chegaram depois dela); não entram na tabela.${cob.via_nota_fiscal ? ` ${fmt(cob.via_nota_fiscal)} pedidos casaram pela nota fiscal.` : ""}`);
    }
    notas.push("Pedido e transporte vêm da base principal; transferências (O PROPRIO) ficam de fora.");
  } else if (cruz) {
    notas.push(`<span class="aviso">Cruzamento indisponível: a base principal ainda não foi publicada com a lista de pedidos em aberto. Use “Base completa”.</span>`);
  } else {
    notas.push(`Soma direta do arquivo de cubagem (<b>${fmt(c.bruto_total.linhas)}</b> notas, <b>${fmtM3(c.bruto_total.m3)}</b> m³), igual à tabela feita à mão: inclui tudo o que está no arquivo, até O PROPRIO e notas já faturadas. Os filtros de canal, centro e etapa não se aplicam.`);
  }
  if (m.principal && m.aviso_defasagem_horas) {
    const h = (dtBR(m.data_extracao) - dtBR(m.principal.data_extracao)) / 3600e3;
    if (Math.abs(h) > m.aviso_defasagem_horas) notas.push(`<span class="aviso">A cubagem foi extraída ${fmtHoras(Math.abs(h))} ${h < 0 ? "antes" : "depois"} da base principal usada no cruzamento; a cobertura tende a cair.</span>`);
  }
  if (c.qualidade && c.qualidade.cubagem_ilegivel) notas.push(`<span class="aviso">${fmt(c.qualidade.cubagem_ilegivel)} valores de cubagem não puderam ser lidos e foram contados como zero.</span>`);
  $("#cub-cobertura").innerHTML = notas.map((x) => `<div>${x}</div>`).join("");

  if (!d) { CUB.copia = null; cont.innerHTML = `<div class="vazio">Sem dados para cruzar.</div>`; return; }
  const seta = (k) => (CUB.ord === k ? (CUB.dir > 0 ? " ▲" : " ▼") : "");
  const col2 = cruz ? "Pedidos" : "NFs";
  cont.innerHTML = `<div class="tabela-wrap"><table class="t cub"><thead><tr>
    <th data-ord="nome">Transportadora${seta("nome")}</th><th class="num" data-ord="ped">${col2}${seta("ped")}</th>${cruz ? `<th class="num" data-ord="sem" title="Pedidos em aberto sem cubagem na base">Sem cubagem${seta("sem")}</th>` : ""}<th class="num" data-ord="m3">Cubagem m³${seta("m3")}</th></tr></thead><tbody>
    ${d.l.map((r) => `<tr ${cruz ? `class="clicavel" tabindex="0" data-transp="${esc(r.nome)}" title="Ver os pedidos desta transportadora"` : ""}><td>${esc(r.nome)}</td><td class="num">${fmt(r.ped)}</td>${cruz ? `<td class="num ${r.sem ? "" : "zero"}">${r.sem ? fmt(r.sem) : "–"}</td>` : ""}<td class="num m3">${fmtM3(r.m3)}</td></tr>`).join("")
      || `<tr><td colspan="4" class="vazio">Nenhum pedido em aberto neste filtro</td></tr>`}
    <tr class="tot"><td>Total Geral</td><td class="num">${fmt(d.ped)}</td>${cruz ? `<td class="num">${d.sem ? fmt(d.sem) : "–"}</td>` : ""}<td class="num m3">${fmtM3(d.m3)}</td></tr>
    </tbody></table></div>`;
  CUB.copia = [["Transportadora", col2, "Cubagem m³"], ...d.l.map((r) => [r.nome, String(r.ped), fmtM3(r.m3)]), ["Total Geral", String(d.ped), fmtM3(d.m3)]];
}
$("#transp-sub").onclick = (e) => { const b = e.target.closest("button[data-sub]"); if (b) { S.sub = b.dataset.sub; renderTransp(); } };
$("#cub-modo").onclick = (e) => { const b = e.target.closest("button[data-modo]"); if (b) { CUB.modo = b.dataset.modo; renderCubagem(); } };
$("#cub-status").onchange = (e) => { CUB.status = e.target.value; renderCubagem(); };
$("#cub-copiar").onclick = () => {
  if (!CUB.copia) return toast("Não há tabela de cubagem para copiar.");
  const cruz = CUB.modo === "cruzado";
  copiaMatriz(CUB.copia, `Cubagem por transportadora · ${cruz ? "pedidos em aberto" : "base completa"} · cubagem extraída em ${fmtDataHora(S.cub.meta.data_extracao)}`,
    "Tabela de cubagem copiada. Cole no WhatsApp, no e-mail ou no Excel.", "cubagem-por-transportadora.csv");
};
$("#t-cub").addEventListener("click", (e) => {
  const th = e.target.closest("th[data-ord]");
  if (th) { const k = th.dataset.ord; CUB.dir = CUB.ord === k ? -CUB.dir : (k === "nome" ? 1 : -1); CUB.ord = k; renderCubagem(); return; }
  const tr = e.target.closest("tr[data-transp]"); if (tr) abrePedidosDe(tr.dataset.transp);
});
$("#t-cub").addEventListener("keydown", (e) => { const tr = e.target.closest("tr[data-transp]"); if (tr && e.key === "Enter") abrePedidosDe(tr.dataset.transp); });

// ============================================================ PEDIDOS EM ABERTO
const COLS_PED = [
  ["Pedido de Venda", "Pedido"], ["Nota Fiscal", "NF"], ["Canal", "Canal"], ["Depósito", "Dep."],
  ["Status WMS", "Status WMS"], ["Status Cockpit", "Etapa"], ["Transportadora", "Transportadora"],
  ["Onda", "Onda"], ["Carga", "Carga"], ["Qtde Volume", "Vol."], ["Cadastrada em", "Cadastro"],
  ["limite", "Prazo"], ["idade", "Idade"], ["parado", "Sem movimento"],
];
function pedidosFiltrados() {
  const f = S.ped, fx = S.dash.regras.faixas_aging_horas;
  const q = f.busca.trim().toUpperCase();
  let l = filtra(T.pedidos).filter((p) =>
    (f.status === "TODOS" || p["Status Cockpit"] === f.status) &&
    (f.prazo === "TODOS" || p["Situação prazo"] === f.prazo) &&
    (f.mud === "TODOS" || p["Mudança"] === f.mud) &&
    (f.transp === "TODOS" || (p.Transportadora || "(sem transportadora)") === f.transp) &&
    (f.wms === "TODOS" || p["Status WMS"] === f.wms) &&
    (!f.corte || ehCorte(p)) &&
    (!q || [p["Pedido de Venda"], p["Nota Fiscal"], p.Onda, p.Carga, p.Transportadora, p["Status WMS"]].some((v) => String(v ?? "").toUpperCase().includes(q))));
  const k = f.ord;
  l.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * f.dir);
  return l;
}
function renderPedidos() {
  if (!S.dash.pedidos_abertos) { $("#t-pedidos").innerHTML = `<div class="vazio">Lista de pedidos desativada na configuração de privacidade.</div>`; return; }
  const st = S.dash.regras.status_no_acompanhamento, fx = S.dash.regras.faixas_aging_horas;
  const transps = [...new Set(filtra(T.pedidos).map((p) => p.Transportadora || "(sem transportadora)"))].sort();
  if (S.ped.transp !== "TODOS" && !transps.includes(S.ped.transp)) transps.unshift(S.ped.transp);
  const wmsL = [...new Set(filtra(T.pedidos).map((p) => p["Status WMS"]).filter(Boolean))].sort();
  $("#ped-wms").innerHTML = `<option value="TODOS">${S.ped.corte ? "Todos com corte" : "Qualquer status WMS"}</option>` + wmsL.map((w) => `<option ${w === S.ped.wms ? "selected" : ""}>${esc(w)}</option>`).join("");
  $("#ped-transp").innerHTML = `<option value="TODOS">Todas as transportadoras</option>` + transps.map((t) => `<option ${t === S.ped.transp ? "selected" : ""}>${esc(t)}</option>`).join("");
  $("#ped-status").innerHTML = `<option value="TODOS">Todas as etapas</option>` + st.map((s) => `<option ${s === S.ped.status ? "selected" : ""}>${s}</option>`).join("");
  const sits = ["Atrasado", "Em risco", "No prazo", "Faturado no prazo", "Faturado fora do prazo"];
  $("#ped-prazo").innerHTML = `<option value="TODOS">Qualquer prazo</option>` + sits.map((r) => `<option ${r === S.ped.prazo ? "selected" : ""}>${r}</option>`).join("");
  const comMud = !!S.dash.comparativo;
  $("#ped-mud").hidden = !comMud;
  if (!comMud) S.ped.mud = "TODOS";
  const mudAb = MUD.map(([k]) => k).filter((k) => T.pedidos.some((p) => p["Mudança"] === k));
  $("#ped-mud").innerHTML = `<option value="TODOS">Qualquer mudança</option>` + mudAb.map((k) => `<option ${k === S.ped.mud ? "selected" : ""}>${k}</option>`).join("");
  const colsPed = comMud ? [...COLS_PED.slice(0, 12), ["Mudança", "Desde a anterior"], ...COLS_PED.slice(12)] : COLS_PED;
  const l = pedidosFiltrados(), porPag = 100, pags = Math.max(1, Math.ceil(l.length / porPag));
  S.ped.pag = Math.min(S.ped.pag, pags - 1);
  const pg = l.slice(S.ped.pag * porPag, (S.ped.pag + 1) * porPag);
  $("#ped-sub").textContent = `${fmt(l.length)} pedidos · idade calculada até a extração (${fmtDataHora(S.dash.meta.data_extracao)})`;
  const cel = (p, k) => {
    const v = p[k];
    if (k === "limite") return `<td>${prazoPill(p)}</td>`;
    if (k === "Mudança") return `<td>${mudPill(p)}</td>`;
    if (k === "idade" || k === "parado") return `<td class="num">${fmtHoras(v)}</td>`;
    if (k === "Cadastrada em") return `<td>${fmtDataHora(v)}</td>`;
    if (k === "Canal") return `<td><span class="pill"><i style="background:${CORES_CANAL[v]}"></i>${NOME_CANAL[v] || v}</span></td>`;
    if (k === "Qtde Volume") return `<td class="num">${fmt(v)}</td>`;
    if (k === "Transportadora" || k === "Status Cockpit") return `<td class="corta" title="${esc(v ?? "")}">${esc(v ?? "")}</td>`;
    return `<td>${esc(v ?? "")}</td>`;
  };
  S.ped.pagina = pg;
  const paginacao = `<div class="pag"><span>Página ${S.ped.pag + 1} de ${pags}</span><div><button class="btn" data-p="-1" ${S.ped.pag === 0 ? "disabled" : ""}>Anterior</button><button class="btn" data-p="1" ${S.ped.pag >= pags - 1 ? "disabled" : ""}>Próxima</button></div></div>`;
  if (CELULAR.matches) {
    $("#t-pedidos").innerHTML = `<div class="ped-cards">${pg.map((p, i) => `<div class="ped-card" role="button" tabindex="0" data-i="${i}">
        <div class="l1"><b>${esc(p["Pedido de Venda"])}</b>${prazoPill(p)}</div>
        <div class="l2"><span>${esc(p["Status Cockpit"])}</span><span>${p["Mudança"] ? mudPill(p) : `NF ${esc(p["Nota Fiscal"] ?? "–")}`}</span></div>
        <div class="l3"><span><span class="pill"><i style="background:${CORES_CANAL[p.Canal]}"></i>${NOME_CANAL[p.Canal] || p.Canal} · ${esc(p["Depósito"])}</span> · ${esc(p.Transportadora ?? "sem transportadora")}</span><span>parado ${fmtHoras(p.parado)}</span></div>
      </div>`).join("") || `<div class="vazio">Nenhum pedido encontrado</div>`}</div>${paginacao}`;
    return;
  }
  $("#t-pedidos").innerHTML = `<div class="tabela-wrap" style="max-height:620px"><table class="t"><thead><tr>${colsPed.map(([k, r]) =>
    `<th data-ord="${k}" class="${["Qtde Volume", "idade", "parado"].includes(k) ? "num" : ""}">${r}${S.ped.ord === k ? (S.ped.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
    <tbody>${pg.map((p, i) => `<tr class="clicavel" tabindex="0" data-i="${i}" aria-label="Ver detalhe do pedido ${esc(p["Pedido de Venda"])}">${colsPed.map(([k]) => cel(p, k)).join("")}</tr>`).join("") || `<tr><td colspan="${colsPed.length}" class="vazio">Nenhum pedido encontrado</td></tr>`}</tbody></table></div>
    <div class="pag"><span>Página ${S.ped.pag + 1} de ${pags}</span><div><button class="btn" data-p="-1" ${S.ped.pag === 0 ? "disabled" : ""}>Anterior</button><button class="btn" data-p="1" ${S.ped.pag >= pags - 1 ? "disabled" : ""}>Próxima</button></div></div>`;
}
$("#t-pedidos").addEventListener("click", (e) => {
  const th = e.target.closest("th[data-ord]");
  if (th) { const k = th.dataset.ord; S.ped.dir = S.ped.ord === k ? -S.ped.dir : (["idade", "parado", "Qtde Volume"].includes(k) ? -1 : 1); S.ped.ord = k; renderPedidos(); }
  const b = e.target.closest("button[data-p]");
  if (b) { S.ped.pag += +b.dataset.p; renderPedidos(); return; }
  const lin = e.target.closest("[data-i]");
  if (lin && S.ped.pagina) abrePedido(S.ped.pagina[+lin.dataset.i]);
});
$("#t-pedidos").addEventListener("keydown", (e) => {
  const lin = e.target.closest("[data-i]");
  if (lin && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); abrePedido(S.ped.pagina[+lin.dataset.i]); }
});

// ============================================================ TRANSFERÊNCIAS (O PROPRIO)
const TF = { busca: "", sit: "ABERTAS", ord: "idade", dir: -1, pagina: [] };
const filtraTf = (arr) => arr.filter((r) =>
  (S.filtros.centro === "TODOS" || r.Centro === S.filtros.centro) &&
  (S.filtros.deposito === "TODOS" || r["Depósito"] === S.filtros.deposito));
function renderTransf() {
  if (!S.dash.transferencias) { $("#t-tf").innerHTML = `<div class="vazio">Transferências não publicadas nesta base. Reprocesse com o pipeline atual.</div>`; $("#tf-kpis").innerHTML = ""; return; }
  const st = S.dash.regras.status_no_acompanhamento;
  const todas = filtraTf(T.transf);
  const abertas = todas.filter((t) => st.includes(t["Status Cockpit"]));
  const exp = todas.filter((t) => t["Status Cockpit"] === "6. Expedido");
  const expHoje = exp.filter((t) => t["Expedido em"] && t["Expedido em"].slice(0, 10) === T.hoje).length;
  const op = abertas.filter((t) => st.slice(0, 4).includes(t["Status Cockpit"]));
  const velha = op.reduce((m, t) => Math.max(m, t.idade), 0);
  $("#tf-kpis").innerHTML = [
    kpi({ rotulo: "Transferências em aberto", valor: fmt(abertas.length), hero: true, det: `${fmt(op.length)} ainda não faturadas · ${fmt(abertas.length - op.length)} faturadas aguardando coleta` }),
    kpi({ rotulo: "Expedidas hoje", valor: fmt(expHoje), det: `${fmt(exp.length)} expedidas na base` }),
    kpi({ rotulo: "Mais antiga não faturada", valor: op.length ? fmtHoras(velha) : "–", det: "desde o cadastro" }),
    kpi({ rotulo: "Total na base", valor: fmt(todas.length), det: (() => { const r = todas.filter((t) => t.Tipo === "Retirada pelo cliente").length;
      return r ? `${fmt(todas.length - r)} transferências · ${fmt(r)} retiradas pelo cliente` : "transportadora O PROPRIO"; })() }),
    kpi({ rotulo: "Volumes das transferências", valor: fmt(soma(todas, "Qtde Volume")), det: `soma da coluna Vol. · ${fmt(soma(abertas, "Qtde Volume"))} em aberto` }),
  ].join("");
  barrasH($("#g-tf-etapas"), { cats: st, series: [{ nome: "Transferências", cor: "var(--brand)", valores: st.map((s) => abertas.filter((t) => t["Status Cockpit"] === s).length) }] });
  const origens = [...new Set(todas.map((t) => `${t.Centro} / ${t["Depósito"]}`))].sort();
  barrasH($("#g-tf-origem"), {
    cats: origens,
    series: [
      { nome: "Em aberto", cor: "var(--brand)", valores: origens.map((o) => abertas.filter((t) => `${t.Centro} / ${t["Depósito"]}` === o).length) },
      { nome: "Expedidas", cor: "var(--good)", valores: origens.map((o) => exp.filter((t) => `${t.Centro} / ${t["Depósito"]}` === o).length) },
    ],
  });
  renderTfLista(todas, abertas, exp);
}
function renderTfLista(todas, abertas, exp) {
  const q = TF.busca.trim().toUpperCase();
  let l = (TF.sit === "ABERTAS" ? abertas : TF.sit === "EXPEDIDAS" ? exp : todas).filter((t) => !q ||
    [t["Pedido de Venda"], t["Nota Fiscal"], t["Destinatário"], t.Onda, t.Carga, t["Status WMS"]].some((v) => String(v ?? "").toUpperCase().includes(q)));
  l = [...l].sort((a, b) => (a[TF.ord] > b[TF.ord] ? 1 : a[TF.ord] < b[TF.ord] ? -1 : 0) * TF.dir);
  TF.pagina = l.slice(0, 300);
  $("#tf-sub").textContent = `${fmt(l.length)} transferências${l.length > 300 ? " · mostrando as 300 primeiras" : ""} · toque para ver a linha do tempo`;
  if (CELULAR.matches) {
    $("#t-tf").innerHTML = `<div class="ped-cards">${TF.pagina.map((t, i) => `<div class="ped-card" role="button" tabindex="0" data-i="${i}">
      <div class="l1"><b>${esc(t["Pedido de Venda"])}</b><span>${fmtHoras(t.idade)}</span></div>
      <div class="l2"><span>${esc(t["Status Cockpit"])}</span><span>${esc(t.Centro)} / ${esc(t["Depósito"])}</span></div>
      <div class="l3"><span>${t.Tipo === "Retirada pelo cliente" ? "Retirada pelo cliente" : esc(t["Destinatário"] ?? "sem destinatário")}</span><span>parado ${fmtHoras(t.parado)}</span></div></div>`).join("") || `<div class="vazio">Nenhuma transferência encontrada</div>`}</div>`;
    return;
  }
  const cols = [["Pedido de Venda", "Pedido"], ["Tipo", "Tipo"], ["Centro", "Centro"], ["Depósito", "Dep."], ["Destinatário", "Destinatário"],
    ["Status Cockpit", "Etapa"], ["Status WMS", "Status WMS"], ["Onda", "Onda"], ["Qtde Volume", "Vol."], ["Cadastrada em", "Cadastro"],
    ["Expedido em", "Expedido"], ["idade", "Idade"], ["parado", "Sem movimento"]];
  const num = ["Qtde Volume", "idade", "parado"];
  const cel = (t, k) => {
    const v = t[k];
    if (k === "idade") return `<td class="num">${t["Expedido em"] ? "–" : fmtHoras(v)}</td>`;
    if (k === "parado") return `<td class="num">${t["Expedido em"] ? "–" : fmtHoras(v)}</td>`;
    if (k === "Cadastrada em" || k === "Expedido em") return `<td>${v ? fmtDataHora(v) : "–"}</td>`;
    if (k === "Qtde Volume") return `<td class="num">${fmt(v)}</td>`;
    if (k === "Destinatário" && v == null) return `<td class="vazio-cel">${t.Tipo === "Retirada pelo cliente" ? "cliente (não publicado)" : "não informado"}</td>`;
    if (k === "Destinatário" || k === "Status Cockpit") return `<td class="corta" title="${esc(v ?? "")}">${esc(v ?? "")}</td>`;
    return `<td>${esc(v ?? "")}</td>`;
  };
  $("#t-tf").innerHTML = `<div class="tabela-wrap" style="max-height:560px"><table class="t"><thead><tr>${cols.map(([k, r]) =>
    `<th data-ord="${k}" class="${num.includes(k) ? "num" : ""}">${r}${TF.ord === k ? (TF.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
    <tbody>${TF.pagina.map((t, i) => `<tr class="clicavel" tabindex="0" data-i="${i}" aria-label="Ver detalhe da transferência ${esc(t["Pedido de Venda"])}">${cols.map(([k]) => cel(t, k)).join("")}</tr>`).join("")
      || `<tr><td colspan="${cols.length}" class="vazio">Nenhuma transferência encontrada</td></tr>`}</tbody></table></div>`;
}
$("#t-tf").addEventListener("click", (e) => {
  const th = e.target.closest("th[data-ord]");
  if (th) { const k = th.dataset.ord; TF.dir = TF.ord === k ? -TF.dir : (["idade", "parado", "Qtde Volume"].includes(k) ? -1 : 1); TF.ord = k; renderTransf(); return; }
  const lin = e.target.closest("[data-i]");
  if (lin) abrePedido(TF.pagina[+lin.dataset.i]);
});
$("#t-tf").addEventListener("keydown", (e) => {
  const lin = e.target.closest("[data-i]");
  if (lin && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); abrePedido(TF.pagina[+lin.dataset.i]); }
});
let tTf;
$("#tf-busca").oninput = (e) => { clearTimeout(tTf); tTf = setTimeout(() => { TF.busca = e.target.value; renderTransf(); }, 180); };
$("#tf-sit").onchange = (e) => { TF.sit = e.target.value; renderTransf(); };

// ============================================================ PEDIDO EM DETALHE
const PASSOS_PED = [
  ["Cadastrado", "Cadastrada em"], ["Onda gerada", "Onda Gerada em"], ["Separado", "Separado em"],
  ["Conferido", "Conferido em"], ["Faturado", "Faturado em"], ["Expedido", "Expedido em"],
];
const ETAPA_LT = ["Cadastro → Onda", "Onda → Separado", "Separado → Conferido", "Conferido → Faturado", "Faturado → Expedido"];
function abrePedido(p) {
  if (!p) return;
  const ref = dtBR(S.dash.meta.data_extracao).getTime();
  const h = (a, b) => (b - a) / 3600e3;
  const datas = PASSOS_PED.map(([, c]) => (p[c] ? dtBR(p[c]).getTime() : null));
  const ultimo = datas.reduce((u, d, i) => (d != null ? i : u), -1);
  const lt = (S.dash.leadtime || []).filter((l) => l.chave === p.Canal);
  const med = (etapa) => lt.find((l) => l.etapa === etapa);
  let anterior = null;
  const itens = PASSOS_PED.map(([nome], i) => {
    const d = datas[i];
    if (d != null) {
      const dur = anterior != null ? `<div class="det">${fmtHoras(h(anterior, d))} depois da etapa anterior</div>` : "";
      anterior = d;
      return `<li class="feito"><span class="pt"></span><span class="nome">${nome}</span><span class="quando">${fmtDataHora(p[PASSOS_PED[i][1]])}</span>${dur}</li>`;
    }
    if (i < ultimo) return `<li class="falta"><span class="pt"></span><span class="nome">${nome}</span><span class="quando">sem registro no WMS</span></li>`;
    if (i === ultimo + 1 && ultimo >= 0 && !String(p["Status Cockpit"]).startsWith("7")) {
      const m = med(ETAPA_LT[ultimo]);
      const parado = h(datas[ultimo], ref);
      let cmp = "";
      if (m && m.mediana != null) {
        const acima = m.p90 != null && parado > m.p90;
        cmp = ` · o normal no ${NOME_CANAL[p.Canal] || p.Canal} é <b>${fmtHoras(m.mediana)}</b>${acima ? ` <span class="alerta">(acima de 90% dos pedidos: ${fmtHoras(m.p90)})</span>` : parado > m.mediana ? " (acima da mediana)" : ""}`;
      }
      return `<li class="aqui"><span class="pt"></span><span class="nome">${nome}</span><span class="quando">aguardando</span>
        <div class="det">Parado aqui há <b>${fmtHoras(parado)}</b>${cmp}</div></li>`;
    }
    return `<li class="pendente"><span class="pt"></span><span class="nome">${nome}</span><span class="quando"></span></li>`;
  }).join("");

  let prazo = "";
  if (p["Situação prazo"]) {
    const lim = p["Limite prazo"] ? ` · limite ${fmtDataHora(p["Limite prazo"])}` : "";
    prazo = `${prazoPill(p)}<span class="pill">Prazo ${p["Prazo (h)"]}h${lim}</span>`;
  }
  const mud = p["Mudança"] ? mudPill(p) : "";
  const campos = [
    [p.Canal ? "Canal" : "Origem", `${p.Canal ? `${NOME_CANAL[p.Canal] || p.Canal} · ` : "Transferência · "}${p.Centro} / ${p["Depósito"]}`], ["Status no WMS", p["Status WMS"]],
    ["Transportadora", p.Transportadora], ["Destinatário", p["Destinatário"]], ["Onda", p.Onda], ["Carga", p.Carga],
    ["Volumes", p["Qtde Volume"]], ["Unidades · SKUs", p["Qtde Uni"] != null ? `${fmt(p["Qtde Uni"])} · ${fmt(p["Qtde SKU"])}` : null],
    ["Antes (base anterior)", p["Status anterior"]],
  ].filter(([, v]) => v != null && v !== "");
  $("#dp-titulo").textContent = `Pedido ${p["Pedido de Venda"]}`;
  $("#dp-sub").textContent = `${p.Canal ? "" : "Transferência · "}${p["Status Cockpit"]}${p["Nota Fiscal"] && p["Nota Fiscal"] !== p["Pedido de Venda"] ? ` · NF ${p["Nota Fiscal"]}` : ""}${p["Expedido em"] ? "" : ` · idade ${fmtHoras(p.idade)}`}`;
  $("#dp-corpo").innerHTML = `<div class="dp-estado">${prazo}${mud}</div>
    <ol class="tl">${itens}</ol>
    <dl class="dp-dados">${campos.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
  $("#dlg-pedido").showModal();
}
$("#dlg-pedido").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
let tBusca;
$("#ped-busca").oninput = (e) => { clearTimeout(tBusca); tBusca = setTimeout(() => { S.ped.busca = e.target.value; S.ped.pag = 0; renderPedidos(); }, 180); };
$("#ped-wms").onchange = (e) => { S.ped.wms = e.target.value; S.ped.corte = false; S.ped.pag = 0; renderPedidos(); };
$("#ped-transp").onchange = (e) => { S.ped.transp = e.target.value; S.ped.pag = 0; renderPedidos(); };
$("#ped-status").onchange = (e) => { S.ped.status = e.target.value; S.ped.pag = 0; renderPedidos(); };
$("#ped-prazo").onchange = (e) => { S.ped.prazo = e.target.value; S.ped.pag = 0; renderPedidos(); };
$("#ped-mud").onchange = (e) => { S.ped.mud = e.target.value; S.ped.pag = 0; renderPedidos(); };
$("#ped-csv").onclick = () => {
  const l = pedidosFiltrados();
  const cols = [...S.dash.pedidos_abertos.cols, "Idade (h)", "Sem movimento (h)"];
  const linhas = l.map((p) => [...S.dash.pedidos_abertos.cols.map((c) => p[c] ?? ""), nf1.format(p.idade), nf1.format(p.parado)]);
  baixaCsv([cols, ...linhas], `pedidos_em_aberto_${T.hoje}.csv`);
};
function baixaCsv(matriz, nome) {
  const txt = "﻿" + matriz.map((r) => r.map((v) => { const s = String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(";")).join("\r\n");
  baixa(new Blob([txt], { type: "text/csv;charset=utf-8" }), nome);
}

// ============================================================ QUALIDADE & HISTÓRICO
const ICONE_AVISO = `<svg viewBox="0 0 16 16"><path d="M8 1.5 15 14H1z" fill="var(--warning)"/><path d="M8 6v4M8 11.6v.4" stroke="#0b0b0b" stroke-width="1.5" stroke-linecap="round"/></svg>`;
function renderQualidade() {
  const q = S.dash.qualidade, r = S.dash.regras;
  const outros = Object.entries(q.removido_outros_depositos || {});
  const linhasF = [
    ["Linhas lidas da exportação", q.linhas_lidas, false],
    [`Transportadora ${r.transportadoras_excluidas.join(", ")} (transferências e retiradas, ver aba Transferências)`, -q.removido_transportadora_excluida, true],
    ["Sem classificação de pedido (sem centro/depósito)", -q.removido_sem_classificacao, true],
    ...outros.map(([k, v]) => [`Depósito fora da regra: ${k}`, -v, true]),
    ...(q.pedidos_duplicados_removidos ? [["Pedidos duplicados", -q.pedidos_duplicados_removidos, true]] : []),
    ["Linhas na base tratada", q.linhas_tratadas, false],
  ];
  $("#q-sub").textContent = `${S.dash.meta.arquivo} · processada em ${fmtDataHora(S.dash.meta.processado_em)} · pipeline v${S.dash.meta.versao_pipeline}`;
  const avisos = [];
  const nm = Object.entries(q.status_nao_mapeados || {});
  if (nm.length) avisos.push(`Status sem regra de conversão: ${nm.map(([k, v]) => `<b>${esc(k)}</b> (${v})`).join(", ")}. Inclua em <code>status_cockpit</code>.`);
  const inc = Object.entries(q.inconsistencias_datas || {});
  if (inc.length) avisos.push(`Datas fora de ordem no WMS (mantidas, só informativo): ${inc.map(([k, v]) => `${k}: ${fmt(v)}`).join("; ")}.`);
  if (q.sem_data_faturamento) avisos.push(`${fmt(q.sem_data_faturamento)} pedidos faturados/expedidos sem data de faturamento no WMS: ficam fora do % no prazo.`);
  if (q.comparativo_erro) avisos.push(`Não foi possível comparar com a base anterior (${esc(q.comparativo_erro)}). O restante do painel está correto.`);
  if (S.dash.meta.sla_cortado_pela_janela) avisos.push(`O % faturado no prazo é medido a partir de ${fmtDiaLongo(S.dash.meta.sla_inicio)}: os primeiros ${S.dash.regras.sla_dias_cobertura ?? 7} dias da exportação ficam de fora porque nela faltam pedidos cadastrados antes do início.`);
  if (q.data_extracao_origem !== "nome do arquivo") avisos.push("O nome do arquivo não traz o horário de extração; foi usada a maior data encontrada na base.");
  $("#q-funil").innerHTML = `<div class="funil-q">${linhasF.map(([t, v, menos]) => `<div class="l"><span class="${menos ? "menos" : ""}">${esc(t)}</span><span class="num">${v < 0 ? "−" + fmt(-v) : fmt(v)}</span></div>`).join("")}</div>
    ${avisos.map((a) => `<div class="aviso">${ICONE_AVISO}<span>${a}</span></div>`).join("")}`;
  $("#q-regras").innerHTML = `<div class="regras"><dl>
    ${Object.entries(r.canais).map(([c, d]) => `<dt>${NOME_CANAL[c] || c}</dt><dd>${d.map((x) => `<span class="tag">${x}</span>`).join("")}</dd>`).join("")}
    <dt>Outros depósitos</dt><dd>removidos</dd>
    <dt>Transportadoras</dt><dd>remove ${r.transportadoras_excluidas.map((x) => `<span class="tag">${x}</span>`).join("")}</dd>
    ${Object.entries(r.status_cockpit).map(([c, l]) => `<dt>${c}</dt><dd>${l.map((x) => `<span class="tag">${x}</span>`).join("")}</dd>`).join("")}
    <dt>Flag de atualização</dt><dd>verde até ${r.flag_atualizacao_horas.verde_ate}h · amarelo até ${r.flag_atualizacao_horas.amarelo_ate}h</dd>
  </dl></div>`;

  const h = S.historico;
  if (h.length >= 2) {
    const canais = S.filtros.canal === "TODOS" ? r.ordem_canais : [S.filtros.canal];
    const st = r.status_no_acompanhamento;
    const val = (s, f) => canais.reduce((a, c) => a + f(s.acompanhamento_por_canal[c] || {}), 0);
    linhas($("#g-hist"), {
      xs: h.map((s) => s.data_extracao), rotX: (x) => fmtDataHora(x), nomeX: (x) => `Base de ${fmtDataHora(x)}`,
      series: [
        { nome: "Em operação (1–4)", cor: "var(--s-ecom)", valores: h.map((s) => val(s, (m) => st.slice(0, 4).reduce((a, k) => a + (m[k] || 0), 0))) },
        { nome: "Aguardando coleta (5)", cor: "var(--s-lojas)", valores: h.map((s) => val(s, (m) => m[st[4]] || 0)) },
      ],
    });
  } else $("#g-hist").innerHTML = `<div class="vazio">A tendência aparece a partir da 2ª base publicada.</div>`;
  $("#t-hist").innerHTML = h.length ? `<div class="tabela-wrap" style="max-height:420px"><table class="t"><thead><tr><th>Extraída em</th><th>Processada em</th><th>Enviada por</th><th>Arquivo</th><th class="num">Linhas lidas</th><th class="num">Tratadas</th><th class="num">Em operação</th><th class="num">Aguard. coleta</th><th class="num">Expedidos no dia</th></tr></thead><tbody>
    ${[...h].reverse().map((s) => `<tr><td>${fmtDataHora(s.data_extracao)}</td><td>${fmtDataHora(s.processado_em)}</td><td>${esc(s.enviado_por)}</td><td>${esc(s.arquivo)}</td><td class="num">${fmt(s.linhas_lidas)}</td><td class="num">${fmt(s.linhas_tratadas)}</td><td class="num">${fmt(s.kpis.backlog_operacao)}</td><td class="num">${fmt(s.kpis.aguardando_coleta)}</td><td class="num">${fmt(s.kpis.expedidos_hoje)}</td></tr>`).join("")}
  </tbody></table></div>` : `<div class="vazio">Sem histórico publicado.</div>`;
}

// ============================================================ render geral
function render() {
  if (!S.dash) return;
  atualizaFrescor();
  $("#f-canal").hidden = S.aba === "transf"; // transferências não têm canal
  ({ visao: renderVisao, acomp: renderAcomp, wms: renderWms, transp: renderTransp, pedidos: renderPedidos, transf: renderTransf, qualidade: renderQualidade })[S.aba]();
  const locais = [];
  if (S.origem === "local") locais.push(`${S.local.nome} (extraída em ${fmtDataHora(S.dash.meta.data_extracao)})`);
  if (S.cubLocal && S.cub) locais.push(`a cubagem ${S.cubLocal.arquivo.name} (extraída em ${fmtDataHora(S.cub.meta.data_extracao)})`);
  $("#faixa-local").hidden = !locais.length;
  if (locais.length) $("#faixa-local-texto").textContent = ` Você está vendo ${locais.join(" e ")}. Ainda não ${locais.length > 1 ? "estão publicadas" : "está publicada"} para o time.`;
  atualizaSeloCub();
  $("#rodape").innerHTML = `Base: ${esc(S.dash.meta.arquivo)} · período de cadastro ${fmtDataHora(S.dash.meta.periodo_base.inicio)} a ${fmtDataHora(S.dash.meta.periodo_base.fim)} · ${fmt(S.dash.qualidade.linhas_tratadas)} pedidos tratados · regras ${S.dash.meta.versao_regras} · pipeline v${S.dash.meta.versao_pipeline}`;
}
let tResize;
addEventListener("resize", () => { clearTimeout(tResize); tResize = setTimeout(render, 150); });

// ============================================================ tema
function aplicaTema(t, salvar) {
  const r = document.documentElement;
  r.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]').content = t === "dark" ? "#071F4D" : "#0A2F6E";
  if (salvar) { r.dataset.temaEscolhido = "1"; try { localStorage.setItem("cockpit-tema", t); } catch {} }
  render();
}
$("#btn-tema").onclick = () => aplicaTema(document.documentElement.dataset.theme === "dark" ? "light" : "dark", true);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
  if (!document.documentElement.dataset.temaEscolhido) aplicaTema(e.matches ? "dark" : "light", false);
});
document.querySelector('meta[name="theme-color"]').content = document.documentElement.dataset.theme === "dark" ? "#071F4D" : "#0A2F6E";

// ============================================================ toast
let tToast;
function toast(msg, acao) {
  const t = $("#toast");
  t.innerHTML = `<span>${msg}</span>${acao ? `<button>${acao.rot}</button>` : ""}`;
  t.hidden = false;
  if (acao) t.querySelector("button").onclick = () => { t.hidden = true; acao.fn(); };
  clearTimeout(tToast); tToast = setTimeout(() => (t.hidden = true), acao ? 20000 : 4500);
}

// ============================================================ download base tratada
$("#btn-baixar").onclick = async () => {
  if (!S.dash) return;
  const nome = `base_tratada_${T.hoje}_${pad(T.horaRef)}h.csv`;
  if (S.origem === "local") return baixa(new Blob([S.local.csv], { type: "text/csv;charset=utf-8" }), nome);
  const r = await fetch("data/base_tratada.csv.gz", { cache: "no-store" });
  if (!r.ok) return toast("Base tratada não encontrada no servidor.");
  let blob = await r.blob();
  try { blob = await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).blob(); }
  catch { return baixa(blob, nome + ".gz"); }
  baixa(new Blob([blob], { type: "text/csv;charset=utf-8" }), nome);
};

// ============================================================ IMPORTAÇÃO (Pyodide em Web Worker)
let worker = null;
const PASSOS = ["Carregando o motor Python (pandas)", "Lendo a base", "Aplicando as regras de tratamento", "Montando as visões"];
function progresso(i, nota) {
  $("#progresso").hidden = false;
  $("#prog-passos").innerHTML = PASSOS.map((p, k) => `<li class="${k < i ? "ok" : k === i ? "ativo" : ""}">${p}</li>`).join("");
  if (nota) $("#prog-nota").textContent = nota;
}
function importar(arquivo) {
  if (!arquivo || MODO_CONSULTA()) return;
  progresso(0, "Na primeira importação o navegador baixa o Python (~15 s). As próximas são bem mais rápidas.");
  worker ??= new Worker("assets/worker.js");
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.tipo === "passo") progresso(m.i);
    if (m.tipo === "erro") { $("#progresso").hidden = true; toast(`Não foi possível processar: ${m.msg}`); console.error(m.msg); }
    if (m.tipo === "ok") {
      $("#progresso").hidden = true;
      if (m.kind === "cubagem") {
        S.cub = JSON.parse(m.cub);
        S.cubLocal = { arquivo, anon: m.anon, nomeAnon: m.nomeAnon };
        if (!S.dash) return toast("Cubagem lida. Importe também a base do Acompanhamento Geral para ver o cruzamento.");
        S.sub = "cubagem"; CUB.modo = "cruzado";
        $('.abas button[data-aba="transp"]').click();   // mostra a cubagem na hora (a aba renderiza)
        render();
        toast(`Cubagem ${arquivo.name} processada em ${nf1.format(m.segundos)} s.`);
        return;
      }
      S.origem = "local"; S.local = { arquivo, csv: m.csv, nome: arquivo.name, anon: m.anon, nomeAnon: m.nomeAnon };
      if (m.cub) S.cub = JSON.parse(m.cub);              // a cubagem que já estava na tela foi cruzada com esta base
      prepara(JSON.parse(m.dash));
      render();
      toast(`Base ${arquivo.name} processada em ${nf1.format(m.segundos)} s.`);
    }
  };
  // a base principal na tela segue junto: a cubagem importada é cruzada com ela; e vice-versa
  const dash = S.dash ? JSON.stringify({ meta: S.dash.meta, pedidos_abertos: S.dash.pedidos_abertos, transferencias: S.dash.transferencias }) : null;
  const cub = S.cub ? JSON.stringify(S.cub) : null;
  arquivo.arrayBuffer().then((buf) => worker.postMessage({ nome: arquivo.name, buf, dash, cub }, [buf]));
}
$("#arquivo").onchange = (e) => { importar(e.target.files[0]); e.target.value = ""; };
let arrasto = 0;
addEventListener("dragenter", (e) => { if (!MODO_CONSULTA() && [...e.dataTransfer.types].includes("Files")) { arrasto++; $("#soltar").hidden = false; } });
addEventListener("dragleave", () => { if (--arrasto <= 0) { arrasto = 0; $("#soltar").hidden = true; } });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); arrasto = 0; $("#soltar").hidden = true; importar(e.dataTransfer.files[0]); });
$("#btn-voltar").onclick = () => carregaPublicado();

// ============================================================ PUBLICAÇÃO (GitHub Contents API)
function repoPadrao() {
  try { const s = localStorage.getItem("cockpit-repo"); if (s) return s; } catch {}
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  if (m) { const seg = location.pathname.split("/").filter(Boolean)[0]; return `${m[1]}/${seg || `${m[1]}.github.io`}`; }
  return "";
}
function envios() {
  const l = [];
  if (S.origem === "local") l.push({ bytes: S.local.anon, nome: S.local.nomeAnon, msg: `Nova base WMS: ${S.local.arquivo.name} (extraída ${fmtDataHora(S.dash.meta.data_extracao)})`, rot: `base do Acompanhamento Geral ${S.local.arquivo.name}` });
  if (S.cubLocal && S.cub) l.push({ bytes: S.cubLocal.anon, nome: S.cubLocal.nomeAnon, msg: `Nova base de cubagem: ${S.cubLocal.arquivo.name} (extraída ${fmtDataHora(S.cub.meta.data_extracao)})`, rot: `cubagem ${S.cubLocal.arquivo.name}` });
  return l;
}
$("#btn-publicar").onclick = () => {
  $("#pub-repo").value = repoPadrao();
  try { $("#pub-token").value = localStorage.getItem("cockpit-token") || ""; $("#pub-lembrar").checked = !!$("#pub-token").value; } catch {}
  $("#pub-erro").hidden = true;
  $("#pub-resumo").textContent = `Será enviado: ${envios().map((x) => x.rot).join(" e ")}.`;
  $("#dlg-publicar").showModal();
};
// envia uma base crua (já sem dados pessoais) para data/entrada/ do repositório
async function enviaAoGitHub(repo, token, { bytes, nome, msg }) {
  const gz = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  const b64 = b64DeBuffer(gz);
  const caminho = `data/entrada/${nome.replace(/[^\w.\-]/g, "_")}.gz`;
  const api = `https://api.github.com/repos/${repo}/contents/${caminho}`;
  const h = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  let sha;
  const ex = await fetch(api, { headers: h });
  if (ex.ok) sha = (await ex.json()).sha;
  const r = await fetch(api, { method: "PUT", headers: h, body: JSON.stringify({ message: msg, content: b64, sha }) });
  if (!r.ok) {
    const erro = r.status === 401 ? "Token inválido ou expirado." : r.status === 403 || r.status === 404 ? "O token não tem acesso de escrita a este repositório." : `GitHub respondeu ${r.status}.`;
    throw new Error(erro);
  }
}
$("#form-publicar").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "ok") return;
  e.preventDefault();
  const repo = $("#pub-repo").value.trim(), token = $("#pub-token").value.trim();
  const btn = $("#pub-ok"); btn.disabled = true; btn.textContent = "Enviando…";
  try {
    try {
      localStorage.setItem("cockpit-repo", repo);
      if ($("#pub-lembrar").checked) localStorage.setItem("cockpit-token", token); else localStorage.removeItem("cockpit-token");
    } catch {}
    const lista = envios();
    const extMain = S.origem === "local" ? S.dash.meta.data_extracao : null;
    const extCub = S.cubLocal && S.cub ? S.cub.meta.data_extracao : null;
    for (const x of lista) await enviaAoGitHub(repo, token, x);   // base crua com os dados pessoais esvaziados (repositório público)
    $("#dlg-publicar").close();
    toast("Enviado. O GitHub está processando; o painel atualiza sozinho em 1–2 min.");
    aguardaPublicacao(extMain, extCub);
  } catch (err) {
    $("#pub-erro").textContent = err.message; $("#pub-erro").hidden = false;
  } finally { btn.disabled = false; btn.textContent = "Enviar base"; }
});
function b64DeBuffer(buf) {
  const b = new Uint8Array(buf); let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
function aguardaPublicacao(extMain, extCub) {
  let n = 0;
  const t = setInterval(async () => {
    if (++n > 40) return clearInterval(t);
    const d = extMain ? await carregaPublicado(true) : null;
    const c = extCub ? await buscaCubagem() : null;
    if ((!extMain || (d && d.meta.data_extracao >= extMain)) && (!extCub || (c && c.meta.data_extracao >= extCub))) {
      clearInterval(t);
      toast("Publicado para o time ✔", { rot: "Ver versão publicada", fn: () => carregaPublicado() });
    }
  }, 15000);
}

// verifica a cada 3 min se há base nova publicada
setInterval(async () => {
  if (S.origem !== "publicado") return;
  const d = await carregaPublicado(true);
  if (d && S.dash && d.meta.data_extracao > S.dash.meta.data_extracao)
    toast(`Nova base disponível (${fmtDataHora(d.meta.data_extracao)}).`, { rot: "Atualizar", fn: () => carregaPublicado() });
  else atualizaCubPublicada();
}, 180000);
setInterval(atualizaFrescor, 30000);

// ============================================================ PWA: modo consulta, instalação, atualização
// No celular e no app instalado o painel é só de consulta: sem importar/publicar.
// ?modo=completo força os botões; ?modo=consulta força o modo leitura no computador.
function MODO_CONSULTA() {
  const q = new URLSearchParams(location.search).get("modo");
  if (q === "completo") return false;
  if (q === "consulta") return true;
  return CELULAR.matches || TOQUE.matches || matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
}
function aplicaModo() { document.documentElement.classList.toggle("consulta", MODO_CONSULTA()); }
CELULAR.addEventListener("change", () => { aplicaModo(); render(); });
aplicaModo();

// atualizar ao tocar no selo de atualização
$("#frescor").onclick = async () => {
  const f = $("#frescor"); f.classList.add("girando");
  const d = await carregaPublicado(true);
  if (d && S.origem === "publicado") { if (!S.cubLocal) S.cub = await buscaCubagem(); prepara(d); render(); }
  setTimeout(() => f.classList.remove("girando"), 400);
  toast(d ? `Base de ${fmtDataHora(d.meta.data_extracao)} carregada${S.offline ? " (sem conexão)" : ""}.` : "Não foi possível buscar a base agora.");
};
// voltar ao app depois de um tempo busca a base mais nova
let saiuEm = 0;
document.addEventListener("visibilitychange", async () => {
  if (document.hidden) { saiuEm = Date.now(); return; }
  if (S.origem === "publicado" && Date.now() - saiuEm > 60000) {
    const d = await carregaPublicado(true);
    if (d && S.dash && d.meta.data_extracao !== S.dash.meta.data_extracao) { if (!S.cubLocal) S.cub = await buscaCubagem(); prepara(d); render(); toast(`Painel atualizado: base de ${fmtDataHora(d.meta.data_extracao)}.`); }
    else { atualizaFrescor(); atualizaCubPublicada(); }
  }
});
addEventListener("online", () => carregaPublicado(true).then((d) => { if (d && S.origem === "publicado") { prepara(d); render(); } }));
addEventListener("offline", () => { $("#faixa-offline").hidden = false; });

// instalação (Android / Chrome / Edge)
let pedidoInstalacao = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); pedidoInstalacao = e; $("#btn-instalar").hidden = false; });
$("#btn-instalar").onclick = async () => {
  if (!pedidoInstalacao) return;
  pedidoInstalacao.prompt();
  const { outcome } = await pedidoInstalacao.userChoice;
  if (outcome === "accepted") $("#btn-instalar").hidden = true;
  pedidoInstalacao = null;
};
addEventListener("appinstalled", () => { $("#btn-instalar").hidden = true; toast("Cockpit instalado. Ele fica junto dos seus apps."); });
// iPhone/iPad: não existe botão de instalar; mostramos a dica uma vez
(function dicaIOS() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  let vista = false; try { vista = localStorage.getItem("cockpit-dica-ios") === "1"; } catch {}
  if (ios && !navigator.standalone && !vista) $("#faixa-ios").hidden = false;
  $("#btn-ios-fechar").onclick = () => { $("#faixa-ios").hidden = true; try { localStorage.setItem("cockpit-dica-ios", "1"); } catch {} };
})();

// service worker: funciona offline e avisa quando há versão nova do painel
if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("sw.js").then((reg) => {
    const avisar = (w) => toast("Nova versão do painel disponível.", { rot: "Atualizar", fn: () => w.postMessage("atualizar") });
    if (reg.waiting && navigator.serviceWorker.controller) avisar(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const w = reg.installing;
      w && w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) avisar(w); });
    });
    setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
  }).catch(() => {});
  let recarregou = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!recarregou) { recarregou = true; location.reload(); } });
}

// ============================================================ início
function abaDoHash() {
  const a = location.hash.slice(1), b = a && $(`.abas button[data-aba="${a}"]`);
  if (b && a !== S.aba) b.click();
}
addEventListener("hashchange", abaDoHash);
abaDoHash();
carregaPublicado();
})();

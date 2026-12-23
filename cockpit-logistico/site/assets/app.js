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
  sap: null,              // sap.json (publicado ou importado): ZSD042 e VL06O cruzadas com o WMS
  sapLocal: [],           // bases SAP importadas e ainda não publicadas: { tipo, arquivo, anon, nomeAnon, nomeEnvio }
  ped: { busca: "", status: "TODOS", prazo: "TODOS", mud: "TODOS", transp: "TODOS", wms: "TODOS", corte: false, canais: null, centros: null, ord: "idade", dir: -1, pag: 0 },
  vis: { canais: [], centros: [], ordem: "fluxo", wms: null, e0Aberta: false },   // filtros próprios da Visão (etapas e lead time); e0Aberta = etapa 0 expandida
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
const fmtDia = (iso) => { if (!iso) return "–"; const p = partesBR(dtBR(iso)); return `${pad(p.d)}/${pad(p.m + 1)}`; };
const fmtDataHoraCompleta = (iso) => { if (!iso) return ""; const p = partesBR(dtBR(iso)); return `${pad(p.d)}/${pad(p.m + 1)}/${p.a} ${pad(p.h)}:${pad(p.mi)}`; };
// Data de referência por canal (E-commerce: Emitido em, só data, conta de 00:00 · Lojas/Garantia: Cadastrada em)
const REF = "Data referência";
const refDe = (p) => p[REF] || p["Cadastrada em"];
const ehCadastro = (canal) => (((S.dash && S.dash.regras.data_referencia_por_canal) || {})[canal] || "Cadastrada em") === "Cadastrada em";
const ROT_REF = "Data de referência (E-com: emissão · Lojas/Garantia: cadastro)";
const DICA_REF = "E-commerce conta da data de emissão (\"Emitido em\"), que não tem hora: idade, prazo e aging partem de 00:00 daquele dia. Lojas e Garantia contam do cadastro (data e hora). Se o pedido de E-commerce vem sem \"Emitido em\", usa o cadastro.";
const dicaRefCanal = (canal) => (ehCadastro(canal) ? "da data e hora de cadastro" : "de 00:00 do dia da emissão (\"Emitido em\" não tem hora)");
const fmtRef = (iso) => (iso && String(iso).endsWith("T00:00:00") ? `${fmtDataHora(iso).slice(0, 5)}` : fmtDataHora(iso));
const fmtDiaISO = (iso) => (iso ? fmtDiaLongo(String(iso).slice(0, 10)) : "");
const chaveDoc = (s) => String(s ?? "").trim().replace(/\.0+$/, "").replace(/^0+/, "");   // Remessa SAP = Pedido de Venda do WMS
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
  return `<span class="pill" title="${esc(s)} · prazo de ${p["Prazo (h)"] ?? "–"}h contado ${dicaRefCanal(p.Canal)} até o faturamento"><i style="background:${SIT_COR[s]}"></i>${esc(curto)}${det}</span>`;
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
  ["Saiu da janela", "var(--axis)", "com data de referência antes do início da base nova"],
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
    etapaPrazo: dash.etapa_prazo ? objs(dash.etapa_prazo) : [],
  };
  T.etapaFonte = montaEtapaFonte();
  const ref = dtBR(dash.meta.data_extracao).getTime();
  for (const p of [...T.pedidos, ...T.transf]) {
    p.idade = (ref - dtBR(refDe(p)).getTime()) / 3600e3;
    const ult = ["Expedido em", "Faturado em", "Conferido em", "Separado em", "Onda Gerada em"].find((c) => p[c]);
    p.parado = (ref - dtBR(ult ? p[ult] : refDe(p)).getTime()) / 3600e3;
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
  try { const r = await fetch(`data/cubagem.json?t=${Date.now()}`, { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; }
}
async function atualizaCubPublicada() {
  if (S.origem !== "publicado" || S.cubLocal || !S.dash) return;
  const c = await buscaCubagem();
  if (!c || (S.cub && c.meta.processado_em === S.cub.meta.processado_em)) return;
  // só troca em silêncio se for coerente com a base na tela (mesma principal) ou uma cubagem nova
  if ((c.meta.principal && c.meta.principal.data_extracao === S.dash.meta.data_extracao) || !S.cub || c.meta.data_extracao !== S.cub.meta.data_extracao) { S.cub = c; render(); }
}
// SAP (ZSD042 + VL06O): arquivo à parte, atualizado por importação (script SAP + Importar base › ZSD042/VL06O). Não existir não é erro.
async function buscaSap() {
  try { const r = await fetch(`data/sap.json?t=${Date.now()}`, { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; }
}
async function atualizaSapPublicada() {
  if (S.origem !== "publicado" || S.sapLocal.length || !S.dash) return;
  const s = await buscaSap();
  if (!s || (S.sap && s.meta.processado_em === S.sap.meta.processado_em)) return;
  S.sap = s; render();
}
function atualizaSeloSap() {
  const el = $("#sap-selo");
  const m = S.sap && S.sap.meta;
  el.hidden = !m || !(m.zsd042 || m.vl06o);
  if (el.hidden) return;
  const q = (x, nome) => (x ? `${nome} ${fmtDataHora(x.data_extracao)}` : `${nome} –`);
  const loc = S.sapLocal.length ? " (local)" : "";
  el.textContent = `${q(m.zsd042, "ZSD042")} · ${q(m.vl06o, "VL06O")}${loc}`;
  const d = (x, nome) => (x ? `${nome} extraída em ${fmtDataHora(x.data_extracao)}` : `${nome}: sem base importada`);
  el.title = `${d(m.zsd042, "ZSD042")}\n${d(m.vl06o, "VL06O")}${loc}\nBases do SAP são importadas à parte e não entram no alarme de atualização do WMS.`;
}
function atualizaSeloCub() {
  const el = $("#cub-selo");
  el.hidden = !S.cub;
  if (S.cub) {
    const loc = S.cubLocal ? " (local)" : "";
    el.textContent = `Cubagem ${fmtDataHora(S.cub.meta.data_extracao)}${loc}`;
    el.title = `Base de cubagem (m³) extraída em ${fmtDataHora(S.cub.meta.data_extracao)}${loc}\nImportada cerca de 1 vez por dia; não entra no alarme de atualização do WMS.`;
  }
}

// data/versao.json é minúsculo e é o que se consulta para saber se há base nova. O GitHub Pages serve data/*.json com
// max-age=600 e o cache:"no-store" não fura o CDN; o ?t= (URL única a cada chamada) fura.
async function buscaVersao() {
  try { const r = await fetch(`data/versao.json?t=${Date.now()}`, { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; }
}
const chaveVersao = (v) => (v && v.data_extracao ? `${v.data_extracao}|${v.processado_em || ""}` : null);

async function carregaPublicado(silencioso = false) {
  try {
    const [r1, r2] = await Promise.all([
      fetch(`data/dashboard.json?t=${Date.now()}`, { cache: "no-store" }),
      fetch(`data/historico.json?t=${Date.now()}`, { cache: "no-store" }),
    ]);
    if (!r1.ok) throw new Error("sem base publicada");
    S.offline = r1.headers.get("X-Cockpit-Offline") === "1";
    $("#faixa-offline").hidden = !S.offline;
    const dash = await r1.json();
    S.historico = r2.ok ? await r2.json() : [];
    S.publicadoExtracao = dash.meta.data_extracao;
    if (silencioso) return dash;                // quem aplica a base silenciosa é quem registra a versão vista
    S.versaoVista = chaveVersao(dash.meta);
    S.origem = "publicado"; S.local = null; S.cubLocal = null; S.sapLocal = [];
    S.cub = await buscaCubagem();
    S.sap = await buscaSap();
    prepara(dash);
    render();
  } catch (e) {
    if (silencioso) return null;
    estadoVazio();
  }
}

function estadoVazio() {
  $("#frescor-titulo").textContent = "WMS · sem base";
  $("#frescor-rot").textContent = "Nenhuma base publicada";
  $("#frescor-detalhe").textContent = "Importe a exportação do Senior WMS";
  $("#frescor").dataset.nivel = "critico";
  $("#kpis").innerHTML = `<div class="cartao largo vazio" style="grid-column:1/-1">Ainda não há base publicada. Use <b>Importar base › Acompanhamento Geral (WMS)</b> (ou arraste o arquivo exportado do Senior WMS para esta página). Depois importe <b>Cubagem (WMS)</b>, <b>ZSD042 (SAP)</b> e <b>VL06O (SAP)</b> pelas outras opções do mesmo menu; no SAP, exporte com o script (<b>Scripts SAP</b>).</div>`;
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
  $("#frescor-titulo").textContent = fmtDataHora(S.dash.meta.data_extracao);
  if (S.aba !== "navegantes") $("#view-sub").textContent = `Base WMS de ${fmtDataHora(S.dash.meta.data_extracao)}`;
  $("#frescor-rot").textContent = rot;
  el.setAttribute("aria-label", `${rot}, ${fmtIdade(min)}. Ver detalhes`);
  const ult = S.historico.length ? S.historico[S.historico.length - 1] : null;
  const por = S.origem === "publicado" && ult && ult.data_extracao === S.dash.meta.data_extracao ? ` · enviada por ${ult.enviado_por}` : "";
  $("#frescor-detalhe").textContent = `Extraída do WMS em ${fmtDataHora(S.dash.meta.data_extracao)}${por}`;
  const pb = S.dash.meta.periodo_base;
  const base = `${fmt(S.dash.qualidade.linhas_lidas)} linhas${pb ? ` · período ${fmtDia(pb.inicio)}–${fmtDia(pb.fim)}` : ""}`;
  $("#frescor-base").textContent = base;
  $("#frescor-regra").textContent = `Processada em ${fmtDataHora(S.dash.meta.processado_em)}. Verde até ${lim.verde_ate}h, amarelo até ${lim.amarelo_ate}h, vermelho acima disso.`;
  $("#frescor-pop").dataset.nivel = nivel;
  document.title = `Cockpit Logístico · ${fmtDataHora(S.dash.meta.data_extracao)}`;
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
const TXT_SOLTAR = $("#soltar div").textContent;
$(".abas").onclick = (e) => {
  const b = e.target.closest("button[data-aba]"); if (!b) return;
  S.aba = b.dataset.aba;
  $$(".abas button").forEach((x) => x.setAttribute("aria-selected", x === b));
  $("#view-titulo").textContent = rotuloAba(b);
  if (TELA_GAVETA.matches) fechaGaveta();
  $$(".aba").forEach((s) => (s.hidden = s.id !== `aba-${S.aba}`));
  const nv = S.aba === "navegantes";                 // Navegantes tem filtros e base próprios
  $(".filtros").hidden = nv;
  if (nv) $("#view-sub").textContent = "";
  $("#soltar div").textContent = nv ? "Solte as bases de Navegantes (ZSD042, ZSD039) aqui" : TXT_SOLTAR;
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
function barrasH(cont, { cats, series, total = true, unidade = "pedidos", aoClicar = null, rotTotal = "Total da etapa" }) {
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
      const html = `<b>${esc(c)}</b>${vis.length > 1 ? linhaTip(o.s.cor, o.s.nome, fmt(o.v)) + linhaTip("", rotTotal, fmt(tot[i])) : linhaTip("", unidade, fmt(o.v))}`;
      if (aoClicar) { p.style.cursor = "pointer"; p.addEventListener("click", () => aoClicar(originais[i], o.s.nome)); }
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
function kpi({ rotulo, valor, det = "", hero = false, delta = null, acao = null, sev = null, dica = "" }) {
  let d = "";
  if (delta) {
    const { v, bomSeSobe, rot, fmtV = (x) => nf.format(x) } = delta;
    if (v != null && isFinite(v)) {
      const cls = Math.abs(v) < 1e-9 || bomSeSobe == null ? "neutro" : (v > 0) === bomSeSobe ? "bom" : "ruim";
      const seta = v > 0 ? "▲" : v < 0 ? "▼" : "■";
      d = `<span class="delta ${cls}">${seta} ${v > 0 ? "+" : ""}${fmtV(v)}</span> ${rot}`;
    }
  }
  const attrs = `class="kpi ${hero ? "hero" : ""} ${acao ? "clicavel" : ""}"${sev ? ` data-sev="${sev}"` : ""}${dica ? ` title="${esc(dica)}"` : ""}${acao ? ` role="button" tabindex="0" data-acao="${acao}"` : ""}`;
  return `<div ${attrs}><div class="rotulo">${rotulo}${dica ? `<span class="ajuda" aria-hidden="true">?</span>` : ""}</div><div class="valor">${valor}</div><div class="det">${d || det}</div></div>`;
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
  const abertos = filtra(T.pedidos).filter((p) => SIT_ABERTAS.includes(p["Situação prazo"]));
  const semLista = !S.dash.pedidos_abertos;
  const fonte = filtra(T.etapaFonte).filter((r) => SIT_ABERTAS.includes(r.situacao));
  const cont = (sit) => soma(fonte.filter((r) => r.situacao === sit), "pedidos");
  const atrasados = cont("Atrasado"), emRisco = cont("Em risco"), naoFat = atrasados + emRisco + cont("No prazo");
  const sla7 = pctPrazo(0, 7), slaAnt = pctPrazo(7, 7);
  const h = T.horaRef;
  const vsOntem = (ev) => {
    const hj = ateHora(ev, T.hoje), on = ateHora(ev, T.ontem);
    return { v: hj - on, bomSeSobe: true, rot: `vs. ${fmt(on)} ontem até ${h}h` };
  };

  $("#kpis").innerHTML = [
    kpi({ rotulo: "Em operação", valor: fmt(backlog), hero: true, det: "etapas 1 a 4, não faturados",
      delta: ant ? { v: backlog - ant.op, bomSeSobe: false, rot: rotAnt } : null,
      dica: "Pedidos no WMS ainda não faturados. Variação contra a base anterior." }),
    kpi({ rotulo: "Atrasados agora", valor: semLista && !T.etapaPrazo.length ? "–" : fmt(atrasados), sev: atrasados > 0 ? "late" : "ok", acao: "atrasados",
      det: `${fmt(emRisco)} em risco · ${fmt(naoFat)} não faturados no total`,
      dica: "Não faturados fora do prazo do canal. Em risco: 75% do prazo consumido." }),
    kpi({ rotulo: "Faturado aguardando coleta", valor: fmt(coleta), det: "etapa 5, sem coleta",
      delta: ant ? { v: coleta - ant.col, bomSeSobe: false, rot: rotAnt } : null,
      dica: "Faturados aguardando a transportadora. Detalhe na aba Transportadoras." }),
    kpi({ rotulo: "Faturados hoje", valor: fmt(totDia("Faturados", T.hoje)), delta: vsOntem("Faturados"),
      dica: "Faturados desde 00:00. Variação contra ontem na mesma hora." }),
    kpi({ rotulo: "Expedidos hoje", valor: fmt(totDia("Expedidos", T.hoje)), delta: vsOntem("Expedidos"),
      dica: "Pedidos expedidos desde 00:00 de hoje. A variação compara com ontem até a mesma hora." }),
    kpi({ rotulo: "Faturado no prazo · 7 dias", valor: fmtPct(sla7.pct),
      det: sla7.n ? `${fmt(sla7.ok)} de ${fmt(sla7.n)} faturados${sla7.completa ? "" : ` (desde ${fmtDiaCurto(sla7.desde)})`}` : "base ainda curta para medir o prazo",
      delta: sla7.n && slaAnt.n && slaAnt.completa ? { v: (sla7.pct - slaAnt.pct) * 100, bomSeSobe: true, rot: "vs. 7 dias anteriores",
        fmtV: (x) => `${nf1.format(x)} p.p.` } : null,
      dica: "Parte dos pedidos faturados nos últimos 7 dias que foi faturada dentro do prazo do canal, contado da data de referência." }),
  ].join("");
  $("#kpis").removeAttribute("aria-busy");

  renderEtapas();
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
  renderLeadtime();
  renderHeat();
}

// ---------------------------------------------------------------- entrada × separação por hora (mapa de calor)
// Fonte: `entrada_separacao` do dashboard.json (canal/centro/depósito × dia da semana × hora); média = soma ÷ nº de
// vezes que o dia da semana aparece na janela. Respeita os filtros do topo.
let HEAT_MODO = "entrada";
const HEAT_NOME = { entrada: "entrando (cadastrados)", separacao: "separados", saldo: "de saldo (entrada − separação)" };
function renderHeat() {
  const es = S.dash.entrada_separacao, cont = $("#g-heat");
  $$("#heat-modo button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.modo === HEAT_MODO));
  if (!es) { cont.innerHTML = `<div class="vazio">Disponível a partir da próxima base publicada.</div>`; return; }
  const nd = es.dias_por_semana, dias = es.dias_semana;
  if (!es.inicio || !nd.some((n) => n)) { cont.innerHTML = `<div class="vazio">A base ainda não tem um dia completo antes da extração.</div>`; return; }
  const z = () => Array.from({ length: 7 }, () => Array(24).fill(0));
  const m = { entrada: z(), separacao: z() };
  for (const r of filtra(objs(es.cubo))) { m.entrada[r.dia_semana][r.hora] += r.entrada; m.separacao[r.dia_semana][r.hora] += r.separacao; }
  for (const k of ["entrada", "separacao"]) m[k] = m[k].map((l, d) => l.map((v) => (nd[d] ? v / nd[d] : null)));
  m.saldo = m.entrada.map((l, d) => l.map((v, h) => (v == null ? null : v - m.separacao[d][h])));
  const val = m[HEAT_MODO], saldo = HEAT_MODO === "saldo";
  const max = Math.max(0, ...val.flat().filter((v) => v != null).map(Math.abs));
  const cor = (v) => {
    if (v == null) return "background:transparent";
    if (!max || Math.abs(v) < 0.05) return "background:var(--surface-2)";
    const a = (0.1 + 0.85 * (Math.abs(v) / max)).toFixed(3);
    return `background:rgba(var(${saldo && v > 0 ? "--heat-pos" : "--heat"}), ${a})`;
  };
  const f1 = (v) => (v == null ? "–" : nf1.format(v));
  const sinal = (v) => (v > 0.05 ? "+" : "") + f1(v);
  const W = Math.max(cont.clientWidth, 280), passoH = W < 520 ? 3 : W < 900 ? 2 : 1;
  const totDia = (d) => (nd[d] ? val[d].reduce((a, v) => a + (v || 0), 0) : null);
  const cel = (d, h) => {
    const t = nd[d] ? `${dias[d]} ${h}h: média de ${f1(m.entrada[d][h])} entrando · ${f1(m.separacao[d][h])} separados · saldo ${sinal(m.saldo[d][h])} (${nd[d]} ${dias[d]} na janela)` : `${dias[d]}: sem dia completo na janela`;
    return `<td style="${cor(val[d][h])}" title="${esc(t)}"></td>`;
  };
  const legendaHeat = saldo
    ? `<div class="heat-leg"><span>separou mais</span><i class="heat-escala div"></i><span>entrou mais</span><small>±${f1(max)} pedidos/h</small></div>`
    : `<div class="heat-leg"><span>0</span><i class="heat-escala seq"></i><span>${f1(max)} pedidos/h</span></div>`;
  cont.innerHTML = `${legendaHeat}<table class="heat" aria-label="Média de pedidos ${HEAT_NOME[HEAT_MODO]} por dia da semana e hora">
    <thead><tr><th scope="col"><span class="sr">Dia</span></th>${Array.from({ length: 24 }, (_, h) => `<th scope="col">${h % passoH ? "" : h}</th>`).join("")}<th scope="col" class="tot" title="Soma do dia (média)">Dia</th></tr></thead>
    <tbody>${dias.map((nome, d) => `<tr><th scope="row">${nome}</th>${Array.from({ length: 24 }, (_, h) => cel(d, h)).join("")}<td class="tot">${totDia(d) == null ? "–" : saldo ? sinal(totDia(d)) : fmt(totDia(d))}</td></tr>`).join("")}</tbody></table>`;
  const sem = dias.filter((_, d) => !nd[d]);
  $("#heat-sub").textContent = `Média por dia da semana nas últimas ${es.semanas} semanas completas da base (${fmtDiaLongo(es.inicio)} a ${fmtDiaLongo(es.fim)}). Entrada = Cadastrada em (o Emitido em do E-commerce não tem hora); separação = Separado em; saldo = entrada − separação.${sem.length ? ` Sem dia completo na janela: ${sem.join(", ")}.` : ""}`;
}
$("#heat-modo").onclick = (e) => { const b = e.target.closest("button[data-modo]"); if (!b || !S.dash) return; HEAT_MODO = b.dataset.modo; renderHeat(); };

// ---------------------------------------------------------------- pedidos em aberto por etapa
// Fonte: agregado `etapa_prazo` do pipeline; bases publicadas antes dele são reconstruídas da lista de pedidos
// (ou, sem lista, das contagens por etapa, sem a divisão por prazo).
function montaEtapaFonte() {
  if (S.dash.etapa_prazo) return objs(S.dash.etapa_prazo);
  const abertos = S.dash.regras.status_no_acompanhamento;
  const m = new Map();
  const soma1 = (r, sit) => { const k = [r.Canal, r.Centro, r["Depósito"], r.status, sit].join("\u0001"); const o = m.get(k) || { Canal: r.Canal, Centro: r.Centro, "Depósito": r["Depósito"], status: r.status, situacao: sit, pedidos: 0 }; o.pedidos += r.pedidos || 1; m.set(k, o); };
  if (S.dash.pedidos_abertos) T.pedidos.forEach((p) => soma1({ Canal: p.Canal, Centro: p.Centro, "Depósito": p["Depósito"], status: p["Status Cockpit"] }, p["Situação prazo"] || "Sem situação"));
  else T.status.filter((r) => abertos.includes(r.status)).forEach((r) => soma1(r, "Sem situação"));
  return [...m.values()];
}
const ETAPA_DICA = {
  "1": "Importado no WMS, aguardando gerar a onda (inclui pedidos com corte).",
  "2": "Onda gerada: separação iniciada ou aguardando separação.",
  "3": "Separação concluída ou em conferência.",
  "4": "Conferido e enviado para faturamento.",
  "5": "Faturado, aguardando a coleta da transportadora (não tem prazo de faturamento a cumprir).",
};
const ETAPA_CURTA = { "1": "Aguardando gerar a onda", "2": "Onda gerada, em separação", "3": "Separado, em conferência", "4": "Conferido, em faturamento", "5": "Faturado, aguardando coleta" };
const IC_SEV = {
  late: `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1 9.5 9h-9z" fill="currentColor"/></svg>`,
  risk: `<svg viewBox="0 0 10 10" aria-hidden="true"><rect x="1.2" y="1.2" width="7.6" height="7.6" rx="1.5" transform="rotate(45 5 5)" fill="currentColor"/></svg>`,
  ok: `<svg viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg>`,
};
function filtroVisaoTxt() {
  const p = [...(S.ped.canais || []).map((c) => NOME_CANAL[c] || c), ...(S.ped.centros || [])];
  return p.length ? p.join(" + ") : "";
}
// Etapa 0: remessas criadas no SAP (ZSD042) que ainda não entraram no WMS: pendentes de integração + bloqueadas no SAP.
// Respeita os filtros do topo e os chips da Visão (centro = Centro WMS, ou o do SAP quando vazio). Não entra no total do WMS.
const E0_NOME = "0. Aguardando entrada no WMS";
function etapa0Dados() {
  const sd = sapD();
  if (!sd || !S.sap.zsd042) return null;
  const st = sapStatus(), cruza = !!(S.sap.zsd042.cobertura && S.sap.zsd042.cobertura.cruzado_com_wms);
  const at = sd.cfg.idade_pendente_atencao_horas ?? 4, cr = sd.cfg.idade_pendente_critica_horas ?? 24;
  const cen = (r) => String(r["Centro WMS"] || r["Centro SAP"] || ""), dep = (r) => String(r["Depósito WMS"] || r["Depósito SAP"] || "");
  const f = S.filtros;
  const rows = sd.rem.filter((r) => (r["Status SAP"] === st.bloqueada || (cruza && r["Status SAP"] === st.pendente)) &&
    (f.canal === "TODOS" || r.Canal === f.canal) && (f.centro === "TODOS" || cen(r) === String(f.centro)) && (f.deposito === "TODOS" || dep(r) === String(f.deposito)) &&
    (!S.vis.canais.length || S.vis.canais.includes(r.Canal)) && (!S.vis.centros.length || S.vis.centros.map(String).includes(cen(r))))
    .sort((a, b) => (b.idade ?? -Infinity) - (a.idade ?? -Infinity));
  const z = { rows, cruza, at, cr, cen, crit: 0, aten: 0, rec: 0, semIdade: 0, bloq: 0 };
  rows.forEach((r) => {
    if (r["Status SAP"] === st.bloqueada) z.bloq++;
    else if (r.idade == null) z.semIdade++;
    else if (r.idade >= cr) z.crit++;
    else if (r.idade >= at) z.aten++;
    else z.rec++;
  });
  z.pend = z.crit + z.aten + z.rec + z.semIdade; z.tot = rows.length;
  return z;
}
const IC_CHEV = `<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2.5 7.5 6 4 9.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
function linhaEtapa0(z, maxTot) {
  const sub = "Criada no SAP, ainda não está no WMS";
  if (!z) return `<li class="etapa etapa0 muda"><div class="etapa0-cab">
      <div class="etapa-nome"><b>${E0_NOME}</b><small>Importe a ZSD042 para ver</small></div>
      <div class="etapa-barra"><span class="etapa-trilho"></span><span class="etapa-total">–</span></div>
      <div class="etapa-sev"><span class="sev sev-nada">sem base do SAP</span></div></div></li>`;
  const segs = [[z.crit, "var(--sev-late)"], [z.aten, "var(--sev-risk)"], [z.rec, "var(--sev-ok)"], [z.semIdade, "var(--axis)"], [z.bloq, "var(--sev-bloq)"]]
    .filter(([n]) => n > 0).map(([n, cor]) => `<i style="width:${(n / (z.tot || 1)) * 100}%;background:${cor}"></i>`).join("");
  const larg = Math.max((z.tot / maxTot) * 100, z.tot ? 1.5 : 0);
  const pendCls = z.crit ? "sev-late" : z.aten ? "sev-risk" : "sev-ok";
  const pendTit = `Pendentes de integração por idade: ${fmt(z.crit)} crítica (≥ ${z.cr}h) · ${fmt(z.aten)} atenção (≥ ${z.at}h) · ${fmt(z.rec)} recente${z.semIdade ? ` · ${fmt(z.semIdade)} sem data` : ""}`;
  const chips = !z.tot ? `<span class="sev sev-nada">nenhuma remessa aguardando</span>`
    : [z.pend ? `<span class="sev ${pendCls}" title="${esc(pendTit)}">${fmt(z.pend)} pendente${z.pend === 1 ? "" : "s"} de integração</span>` : "",
       z.bloq ? `<span class="sev sev-bloq" title="Remessas na lista bloqueada do SAP (bloqueio de faturamento)">${fmt(z.bloq)} bloqueada${z.bloq === 1 ? "" : "s"} no SAP</span>` : ""].join("");
  const nota = z.cruza ? "" : `<span class="etapa0-nota">sem base do WMS para cruzar: só as bloqueadas no SAP</span>`;
  const abre = z.tot > 0, aberta = abre && S.vis.e0Aberta;
  const rot = `${E0_NOME}: ${fmt(z.tot)} remessas, ${fmt(z.pend)} pendentes de integração, ${fmt(z.bloq)} bloqueadas no SAP`;
  const nome = `${abre ? IC_CHEV : ""}<span class="etapa0-tit"><b>${E0_NOME}</b><small>${sub}</small>${nota}</span>`;
  const barra = `<span class="etapa-trilho"><span class="etapa-fill" style="width:${larg}%">${segs}</span></span><span class="etapa-total">${fmt(z.tot)}</span>`;
  const cab = abre
    ? `<button type="button" class="etapa-nome" data-e0="1" aria-expanded="${aberta}" aria-controls="etapa0-det" title="Mostrar ou esconder as remessas">${nome}</button>
       <button type="button" class="etapa-barra" data-e0="1" aria-expanded="${aberta}" aria-controls="etapa0-det" aria-label="${esc(rot)}. Mostrar ou esconder a lista">${barra}</button>`
    : `<div class="etapa-nome">${nome}</div><div class="etapa-barra">${barra}</div>`;
  if (!abre) return `<li class="etapa etapa0"><div class="etapa0-cab">${cab}<div class="etapa-sev">${chips}</div></div></li>`;
  const st = sapStatus(), MAX = 300, vis = z.rows.slice(0, MAX);
  const umCanal = S.vis.canais.length === 1 ? S.vis.canais[0] : "";
  const tr = (r) => {
    const b = r["Status SAP"] === st.bloqueada;
    return `<tr><td>${esc(r.Remessa)}</td><td><span class="pill"><i style="background:${b ? "var(--sev-bloq)" : "var(--critical)"}"></i>${b ? "Bloqueada no SAP" : "Pendente de integração"}</span></td>
      <td>${esc(NOME_CANAL[r.Canal] || r.Canal || "–")}</td><td>${esc(z.cen(r) || "–")}</td><td>${r["Criada em"] ? fmtDataHoraCompleta(r["Criada em"]) : "–"}</td><td class="num">${sapIdadePill(r)}</td>
      <td class="corta" title="${esc(r.Transportadora ?? "")}">${esc(r.Transportadora ?? "–")}</td><td class="corta" title="${esc(r.Bloqueio ?? "")}">${esc(r.Bloqueio || "–")}</td></tr>`;
  };
  const det = `<div class="etapa0-det" id="etapa0-det" ${aberta ? "" : "inert"}><div class="etapa0-det-in">
      <div class="etapa0-det-cab"><span>${fmt(z.tot)} remessa${z.tot === 1 ? "" : "s"}, da mais antiga para a mais nova${z.tot > MAX ? ` · mostrando as ${MAX} mais antigas` : ""} · idade até a extração da ZSD042</span>
        <a href="#sap" data-sap-canal="${esc(umCanal)}">Ver na Integração SAP</a></div>
      <div class="tabela-wrap etapa0-tab"><table class="t"><thead><tr><th>Remessa</th><th>Status</th><th>Canal</th><th>Centro</th><th>Criada em</th><th class="num">Idade</th><th>Transportadora</th><th>Bloqueio</th></tr></thead>
        <tbody>${vis.map(tr).join("")}</tbody></table></div></div></div>`;
  return `<li class="etapa etapa0${aberta ? " aberta" : ""}" data-e0li="1"><div class="etapa0-cab">${cab}<div class="etapa-sev">${chips}</div></div>${det}</li>`;
}
function alternaEtapa0(li) {
  const ab = !li.classList.contains("aberta");
  S.vis.e0Aberta = ab;
  li.classList.toggle("aberta", ab);
  $$("[data-e0]", li).forEach((b) => b.setAttribute("aria-expanded", ab));
  const det = $(".etapa0-det", li); if (det) det.inert = !ab;
}
function renderEtapas() {
  const regras = S.dash.regras, st = regras.status_no_acompanhamento;
  const base = filtra(T.etapaFonte);
  const canaisOpc = regras.ordem_canais.filter((c) => base.some((r) => r.Canal === c));
  S.vis.canais = S.vis.canais.filter((c) => canaisOpc.includes(c));
  const doCanal = base.filter((r) => !S.vis.canais.length || S.vis.canais.includes(r.Canal));
  const centrosOpc = [...new Set(doCanal.map((r) => r.Centro))].sort();
  S.vis.centros = S.vis.centros.filter((c) => centrosOpc.includes(c));
  const dados = doCanal.filter((r) => !S.vis.centros.length || S.vis.centros.includes(r.Centro));
  const cCentro = base.filter((r) => !S.vis.centros.length || S.vis.centros.includes(r.Centro));

  const chipCanal = (c) => `<button type="button" class="chip" data-fc="${esc(c)}" aria-pressed="${S.vis.canais.includes(c)}"><i style="background:${CORES_CANAL[c] || "var(--axis)"}"></i>${esc(NOME_CANAL[c] || c)}<small>${fmt(soma(cCentro.filter((r) => r.Canal === c), "pedidos"))}</small></button>`;
  const chipCentro = (z) => `<button type="button" class="chip" data-fz="${esc(z)}" aria-pressed="${S.vis.centros.includes(z)}">${esc(z)}<small>${fmt(soma(doCanal.filter((r) => r.Centro === z), "pedidos"))}</small></button>`;
  const algum = S.vis.canais.length || S.vis.centros.length;
  $("#etapas-filtros").innerHTML =
    `<div class="grupo" role="group" aria-label="Filtrar etapas por canal"><span class="chips-rot">Canal</span>${canaisOpc.map(chipCanal).join("")}</div>` +
    `<div class="grupo" role="group" aria-label="Filtrar etapas por centro"><span class="chips-rot">Centro</span>${centrosOpc.map(chipCentro).join("") || `<span class="nota">sem centros</span>`}${algum ? `<button type="button" class="chip limpar" data-limpa="1">Limpar filtros</button>` : ""}</div>`;
  $$("#etapas-ordem button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.ordem === S.vis.ordem));

  let lin = st.map((s, i) => {
    const r = dados.filter((x) => x.status === s);
    const n = (sit) => soma(r.filter((x) => x.situacao === sit), "pedidos");
    const tot = soma(r, "pedidos"), late = n("Atrasado"), risk = n("Em risco"), ok = n("No prazo");
    const porCanal = regras.ordem_canais.map((c) => { const rc = r.filter((x) => x.Canal === c); return { c, tot: soma(rc, "pedidos"), late: soma(rc.filter((x) => x.situacao === "Atrasado"), "pedidos") }; }).filter((x) => x.tot);
    return { s, i, tot, late, risk, ok, fora: n("Faturado fora do prazo"), porCanal, prazo: i < 4 };
  });
  const e0 = etapa0Dados();
  const maxTot = Math.max(...lin.map((l) => l.tot), e0 ? e0.tot : 0, 1);
  const topo = lin.filter((l) => l.prazo && (l.late || l.risk)).sort((a, b) => b.late - a.late || b.risk - a.risk)[0];
  if (S.vis.ordem === "urgencia") lin = [...lin].sort((a, b) => b.late - a.late || b.risk - a.risk || b.tot - a.tot);
  const totGeral = lin.reduce((a, l) => a + l.tot, 0), lateGeral = lin.reduce((a, l) => a + l.late, 0), riskGeral = lin.reduce((a, l) => a + l.risk, 0);
  const pz = regras.prazos_faturamento_horas || {};
  $("#g-etapas-sub").textContent = `${fmt(totGeral)} pedidos · ${fmt(lateGeral)} atrasados · ${fmt(riskGeral)} em risco · prazo ${Object.entries(pz).filter(([c]) => canaisOpc.includes(c)).map(([c, h]) => `${NOME_CANAL[c] || c} ${h}h`).join(" · ")}${e0 && e0.tot ? ` · ${fmt(e0.tot)} aguardando entrada no WMS` : ""}`;

  const linha = (l) => {
    const urg = topo && topo.s === l.s;
    const outros = Math.max(l.tot - l.late - l.risk - l.ok, 0);
    const seg = l.prazo
      ? [[l.late, "var(--sev-late)", "Atrasado"], [l.risk, "var(--sev-risk)", "Em risco"], [l.ok, "var(--sev-ok)", "No prazo"], [outros, "var(--axis)", "Sem data de referência"]]
      : [[l.tot, "var(--a2)", "Aguardando coleta"]];
    const larg = (l.tot / maxTot) * 100;
    const segs = seg.filter(([n]) => n > 0).map(([n, cor]) => `<i style="width:${(n / (l.tot || 1)) * 100}%;background:${cor}"></i>`).join("");
    const chips = !l.tot ? `<span class="sev sev-nada">sem pedidos</span>` : l.prazo
      ? [l.late ? `<button type="button" class="sev sev-late" data-etapa="${esc(l.s)}" data-sit="Atrasado" title="Ver os ${fmt(l.late)} pedidos atrasados desta etapa">${IC_SEV.late}${fmt(l.late)} atrasado${l.late > 1 ? "s" : ""}</button>` : "",
         l.risk ? `<button type="button" class="sev sev-risk" data-etapa="${esc(l.s)}" data-sit="Em risco" title="Ver os ${fmt(l.risk)} pedidos em risco desta etapa">${IC_SEV.risk}${fmt(l.risk)} em risco</button>` : "",
         l.ok ? `<button type="button" class="sev sev-ok" data-etapa="${esc(l.s)}" data-sit="No prazo" title="Ver os ${fmt(l.ok)} pedidos no prazo desta etapa">${IC_SEV.ok}${fmt(l.ok)} no prazo</button>` : ""].join("")
      : (l.fora ? `<span class="sev" title="Faturados depois do prazo do canal">${fmt(l.fora)} faturados fora do prazo</span>` : `<span class="sev sev-nada">aguardando coleta</span>`);
    const tipo = `<b>${esc(l.s)}</b>${l.porCanal.map((x) => linhaTip(CORES_CANAL[x.c], NOME_CANAL[x.c] || x.c, `${fmt(x.tot)}${l.prazo && x.late ? ` · ${fmt(x.late)} atras.` : ""}`)).join("")}${linhaTip("", "Total da etapa", fmt(l.tot))}`;
    return `<li class="etapa${urg ? " urgente" : ""}" data-tip="${esc(tipo)}">
      <button type="button" class="etapa-nome" data-etapa="${esc(l.s)}" title="${esc(ETAPA_DICA[l.i + 1] || "")} Abrir a lista de pedidos desta etapa.">
        ${urg ? `<span class="selo">${l.late ? "Mais atrasados" : "Mais em risco"}</span>` : ""}<b>${esc(l.s)}</b><small>${esc(ETAPA_CURTA[l.i + 1] || "")}</small>
      </button>
      <button type="button" class="etapa-barra" data-etapa="${esc(l.s)}" aria-label="${esc(`${l.s}: ${fmt(l.tot)} pedidos, ${fmt(l.late)} atrasados, ${fmt(l.risk)} em risco. Abrir a lista`)}">
        <span class="etapa-trilho"><span class="etapa-fill" style="width:${Math.max(larg, l.tot ? 1.5 : 0)}%">${segs}</span></span><span class="etapa-total">${fmt(l.tot)}</span>
      </button>
      <div class="etapa-sev">${chips}</div></li>`;
  };
  const legE0 = e0 ? `<span><i style="background:var(--sev-bloq)"></i>Bloqueada no SAP (etapa 0)</span><span>Etapa 0, pendente de integração: vermelho ≥ ${e0.cr}h, âmbar ≥ ${e0.at}h desde a criação</span>` : "";
  $("#g-etapas").innerHTML = totGeral || algum || (e0 && e0.tot)
    ? `<ol class="etapas">${linhaEtapa0(e0, maxTot)}${lin.map(linha).join("")}</ol><div class="etapas-leg"><span><i style="background:var(--sev-late)"></i>Atrasado: passou do prazo do canal</span><span><i style="background:var(--sev-risk)"></i>Em risco: consumiu ${Math.round((regras.prazo_risco_pct ?? 0.75) * 100)}% do prazo</span><span><i style="background:var(--sev-ok)"></i>No prazo</span><span><i style="background:var(--a2)"></i>Aguardando coleta (etapa 5)</span>${legE0}</div>`
    : `<div class="vazio">Nenhum pedido em aberto para este filtro.</div>`;
}
(() => {
  const raiz = $("#c-etapas");
  raiz.addEventListener("click", (e) => {
    const fc = e.target.closest("[data-fc]"), fz = e.target.closest("[data-fz]"), li = e.target.closest("[data-limpa]"), od = e.target.closest("[data-ordem]"), et = e.target.closest("[data-etapa]");
    const alterna = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
    const e0 = e.target.closest("li[data-e0li]");
    if (e0) {   // etapa 0: expande/recolhe a lista na própria linha (cliques dentro da lista não recolhem)
      if (!e.target.closest(".etapa0-det, a")) alternaEtapa0(e0);
      return;
    }
    if (fc) S.vis.canais = alterna(S.vis.canais, fc.dataset.fc);
    else if (fz) S.vis.centros = alterna(S.vis.centros, fz.dataset.fz);
    else if (li) S.vis = { ...S.vis, canais: [], centros: [] };
    else if (od) S.vis.ordem = od.dataset.ordem;
    else if (et) { abrePedidosEtapa(et.dataset.etapa, et.dataset.sit || "TODOS", true); return; }
    else return;
    renderEtapas();
    const foco = fc ? `[data-fc="${CSS.escape(fc.dataset.fc)}"]` : fz ? `[data-fz="${CSS.escape(fz.dataset.fz)}"]` : od ? `[data-ordem="${od.dataset.ordem}"]` : null;
    if (foco) { const n = $(foco, raiz); if (n) n.focus(); }   // mantém o foco do teclado após redesenhar
  });
  raiz.addEventListener("mousemove", (e) => { const li = e.target.closest("li[data-tip]"); if (li) mostraTip(li.dataset.tip, e); else escondeTip(); });
  raiz.addEventListener("mouseleave", escondeTip);
})();
function abrePedidosEtapa(etapa = "TODOS", prazo = "TODOS", doFiltroVisao = false) {
  Object.assign(S.ped, { busca: "", status: etapa, prazo, mud: "TODOS", transp: "TODOS", wms: "TODOS", corte: false, pag: 0, extra: null,
    canais: doFiltroVisao && S.vis.canais.length ? [...S.vis.canais] : null, centros: doFiltroVisao && S.vis.centros.length ? [...S.vis.centros] : null });
  $("#ped-busca").value = "";
  $('.abas button[data-aba="pedidos"]').click();
}
$("#kpis").addEventListener("click", (e) => { if (e.target.closest('[data-acao="atrasados"]')) abrePedidosEtapa("TODOS", "Atrasado"); });
$("#kpis").addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.closest('[data-acao="atrasados"]')) { e.preventDefault(); abrePedidosEtapa("TODOS", "Atrasado"); } });

// ---------------------------------------------------------------- lead time por etapa, com filtro de Status WMS
// Recalculado no navegador a partir de `leadtime_status` (um registro por pedido, tempos em minutos):
// mediana e p90 não se somam entre grupos. Mesma conta do pipeline (recalcular_leadtime): descarta tempos
// negativos e usa interpolação linear nos quantis.
function quantil(ord, q) {
  if (!ord.length) return null;
  const pos = (ord.length - 1) * q, i = Math.floor(pos);
  return i + 1 < ord.length ? ord[i] + (ord[i + 1] - ord[i]) * (pos - i) : ord[i];
}
function statsMin(vals) {
  const v = vals.filter((x) => x != null && x >= 0).sort((a, b) => a - b);
  return v.length ? { n: v.length, mediana: quantil(v, 0.5) / 60, p90: quantil(v, 0.9) / 60 } : { n: 0, mediana: null, p90: null };
}
const LT_DICA = {
  "Referência → Onda": "Da data de referência do pedido (E-commerce: emissão · Lojas/Garantia: cadastro) até Onda Gerada em",
  "Onda → Separado": "De Onda Gerada em até Separado em",
  "Separado → Conferido": "De Separado em até Conferido em",
  "Conferido → Faturado": "De Conferido em até Faturado em",
  "Faturado → Expedido": "De Faturado em até Expedido em",
  "Total (Referência → Expedido)": "Da data de referência até Expedido em (só pedidos já expedidos)",
};
function leadChave() {
  if (S.filtros.deposito !== "TODOS") return S.filtros.deposito;
  if (S.filtros.canal !== "TODOS") return S.filtros.canal;
  return "TODOS";
}
const leadSel = () => S.dash.leadtime.filter((l) => l.chave === leadChave());
function renderLeadtime() {
  const lt = S.dash.leadtime_status, dias = S.dash.regras.dias_leadtime;
  let etapas, rows, resumo, filtros = "";
  if (!lt) {   // base publicada antes do recorte por Status WMS: tabela fixa de expedidos
    $("#lt-filtros").hidden = true;
    etapas = leadSel(); rows = null;
    resumo = `Pedidos expedidos nos últimos ${dias} dias · ${leadChave() === "TODOS" ? "todos os canais" : leadChave()}. O filtro por Status WMS aparece na próxima base processada.`;
  } else {
    $("#lt-filtros").hidden = false;
    const d = lt.dims, g = S.filtros;
    const noEscopo = lt.rows.filter((r) => (g.canal === "TODOS" || d.Canal[r[0]] === g.canal) && (g.centro === "TODOS" || d.Centro[r[1]] === g.centro) && (g.deposito === "TODOS" || d["Depósito"][r[2]] === g.deposito));
    const cont = new Map(); noEscopo.forEach((r) => cont.set(r[3], (cont.get(r[3]) || 0) + 1));
    const ordemEtapa = Object.keys(S.dash.regras.status_cockpit);
    const lista = [...cont.keys()].sort((a, b) => ordemEtapa.indexOf(d.etapa_status_wms[a]) - ordemEtapa.indexOf(d.etapa_status_wms[b]) || cont.get(b) - cont.get(a));
    if (S.vis.wms === null) S.vis.wms = d["Status WMS"].includes("EXPEDIDO") ? ["EXPEDIDO"] : [];
    S.vis.wms = S.vis.wms.filter((w) => lista.some((i) => d["Status WMS"][i] === w));
    const sel = new Set(S.vis.wms);
    rows = noEscopo.filter((r) => !sel.size || sel.has(d["Status WMS"][r[3]]));
    filtros = `<div class="grupo" role="group" aria-label="Filtrar lead time por Status WMS"><span class="chips-rot">Status WMS</span>
      <button type="button" class="chip" data-wtodos="1" aria-pressed="${!sel.size}" title="Considerar pedidos em qualquer status">Todos<small>${fmt(noEscopo.length)}</small></button>
      ${lista.map((i) => { const w = d["Status WMS"][i]; return `<button type="button" class="chip" data-w="${esc(w)}" aria-pressed="${sel.has(w)}" title="${esc(`Etapa ${String(d.etapa_status_wms[i]).split(".")[0]} · ${d.etapa_status_wms[i]}`)}">${esc(w)}<small>${fmt(cont.get(i))}</small></button>`; }).join("")}</div>`;
    etapas = lt.etapas.map((nome, k) => ({ etapa: nome, ...statsMin(rows.map((r) => r[4 + k])) }));
    resumo = `${fmt(rows.length)} pedidos · ${sel.size ? [...sel].join(", ") : "todos os status"} · universo: pedidos em aberto e expedidos nos últimos ${dias} dias${g.canal !== "TODOS" ? ` · ${NOME_CANAL[g.canal] || g.canal}` : ""}${g.centro !== "TODOS" ? ` · ${g.centro}` : ""}${g.deposito !== "TODOS" ? ` · dep. ${g.deposito}` : ""}`;
  }
  $("#lt-filtros").innerHTML = filtros;
  $("#lt-sub").textContent = lt ? "Tempo entre os registros do WMS, por pedido, nos status escolhidos" : `Pedidos expedidos nos últimos ${dias} dias`;
  const passos = etapas.filter((l) => !l.etapa.startsWith("Total"));
  const maxP = Math.max(...passos.map((l) => l.p90 || 0), 1);
  if (rows && !rows.length) { $("#t-leadtime").innerHTML = `<div class="vazio">Nenhum pedido nos status escolhidos para este filtro.</div>`; return; }
  const linha = (l) => {
    const total = l.etapa.startsWith("Total");
    const barra = total ? "" : `<div class="lt-barra" role="img" aria-label="mediana ${fmtHoras(l.mediana)}, 90% até ${fmtHoras(l.p90)}"><i class="p90" style="width:${l.p90 ? Math.max(2, (l.p90 / maxP) * 100) : 0}%"></i><i class="med" style="width:${l.mediana ? Math.max(1.5, (l.mediana / maxP) * 100) : 0}%"></i></div>`;
    return `<tr${total ? ' style="font-weight:600"' : ""}><td title="${esc(LT_DICA[l.etapa] || "")}">${esc(l.etapa)}</td><td class="num">${fmtHoras(l.mediana)}</td><td class="num">${fmtHoras(l.p90)}</td><td class="barra-lt">${barra}</td><td class="num">${fmt(l.n)}</td></tr>`;
  };
  $("#t-leadtime").innerHTML = `<div class="tabela-wrap"><table class="t lt"><thead><tr><th>Passo</th>
    <th class="num" title="Metade dos pedidos levou até este tempo">Mediana</th><th class="num" title="9 em cada 10 pedidos levaram até este tempo (percentil 90)">90% em até</th>
    <th title="Barra clara: 90% em até · barra escura: mediana"><span class="nota">mediana · 90%</span></th><th class="num" title="Pedidos que têm os dois registros do passo">Pedidos</th></tr></thead><tbody>${etapas.map(linha).join("")}</tbody></table></div>
    <p class="lt-resumo">${esc(resumo)}</p>`;
}
$("#c-lead").addEventListener("click", (e) => {
  const w = e.target.closest("[data-w]"), t = e.target.closest("[data-wtodos]");
  if (!w && !t) return;
  if (t) S.vis.wms = [];
  else S.vis.wms = S.vis.wms.includes(w.dataset.w) ? S.vis.wms.filter((x) => x !== w.dataset.w) : [...S.vis.wms, w.dataset.w];
  renderLeadtime();
  const foco = w ? `[data-w="${CSS.escape(w.dataset.w)}"]` : "[data-wtodos]";
  const n = $(foco, $("#c-lead")); if (n) n.focus();
});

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
  const tip = (a, b, v) => a === NOVO ? `${fmt(v)} pedidos novos já estão em ${b}` : b === FORA ? `${fmt(v)} pedidos em ${a} não estão nesta base (data de referência antes do início da janela ou removidos)`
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
  Object.assign(S.ped, { busca: "", status: "TODOS", prazo: "TODOS", mud: b.dataset.mud, canais: null, centros: null, pag: 0, extra: null });
  $("#ped-busca").value = "";
  $('.abas button[data-aba="pedidos"]').click();
});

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

function renderAcomp() { renderPivots($("#pivots"), "cockpit"); renderMat(); }

// ============================================================ PRODUTO ACABADO × PEÇAS
// Tipo de material pelo depósito do WMS (regras.json → depositos_tipo). Bases publicadas antes da regra usam o mapa abaixo.
const ehCorte = (p) => /CORTE/.test(String(p["Status WMS"] || "").toUpperCase());
const DEP_TIPO_PADRAO = { B110: "PA", B114: "PA", B413: "PA", B149: "PA", B137: "PA", B130: "Peças", B412: "Peças", B416: "Peças" };
const tipoDe = (p) => (S.dash.regras.depositos_tipo || DEP_TIPO_PADRAO)[String(p["Depósito"] || "")] || "Outros";
const TIPO_ORD = { PA: 0, "Peças": 1, Outros: 2 };
const TIPO_NOME = { TODOS: "Todos", PA: "Produto Acabado", "Peças": "Peças" };
const tagTipo = (t) => `<span class="tag-tipo ${t === "PA" ? "pa" : t === "Peças" ? "pecas" : ""}">${esc(t)}</span>`;
const MAT_AGR = {
  tipo: ["Tipo", (p) => tipoDe(p)],
  deposito: ["Depósito", (p) => `${p["Depósito"] || "?"} · ${tipoDe(p)}`],
  canal_tipo: ["Canal × Tipo", (p) => `${NOME_CANAL[p.Canal] || p.Canal} · ${tipoDe(p)}`],
  canal_deposito: ["Canal × Depósito", (p) => `${NOME_CANAL[p.Canal] || p.Canal} · ${p["Depósito"] || "?"}`],
  centro_deposito: ["Centro × Depósito", (p) => `${p.Centro} / ${p["Depósito"] || "?"} · ${tipoDe(p)}`],
};
const MAT_ETAPAS = () => S.dash.regras.status_no_acompanhamento.filter((s) => !String(s).startsWith("5"));
const MAT_COR_ETAPA = ["#9db8e8", "#5b8fe0", "#1857C8", "#0A2F6E"];
const aberto = (p) => !String(p["Status Cockpit"] || "").startsWith("5");
const matOk = (p) => (S.mat.tipo === "TODOS" || tipoDe(p) === S.mat.tipo) && (!S.mat.deps.length || S.mat.deps.includes(String(p["Depósito"])));
const mediana = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
function matFaixas() {
  const fx = S.dash.regras.faixas_aging_horas || [24, 48, 72], cores = ["var(--good)", "var(--warning)", "var(--serious)", "var(--critical)"];
  return [...fx, Infinity].map((lim, i) => ({ nome: i === 0 ? `até ${fx[0]} h` : lim === Infinity ? `acima de ${fx[i - 1]} h` : `${fx[i - 1]}–${lim} h`,
    cor: cores[Math.min(i, 3)], ok: (h) => h >= (i ? fx[i - 1] : -Infinity) && h < lim }));
}
// Ordem dos grupos: tipo (PA, Peças), canal na ordem das regras, depósito.
function matOrdem(a, b) {
  const oc = S.dash.regras.ordem_canais || [], ka = (x) => [x.canalIdx, TIPO_ORD[x.tipo] ?? 9, x.chave];
  const A = ka(a), B = ka(b);
  for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) return A[i] < B[i] ? -1 : 1;
  return 0;
}
function matDados() {
  const fk = MAT_AGR[S.mat.agr][1], porCanal = S.mat.agr.startsWith("canal"), oc = S.dash.regras.ordem_canais || [];
  const peds = filtra(T.pedidos).filter((p) => aberto(p) && matOk(p));
  const m = new Map();
  for (const p of peds) {
    const k = fk(p);
    if (!m.has(k)) m.set(k, { chave: k, tipo: tipoDe(p), canal: p.Canal, canalIdx: porCanal ? oc.indexOf(p.Canal) : 0, peds: [] });
    m.get(k).peds.push(p);
  }
  const grupos = [...m.values()].sort(matOrdem);
  grupos.forEach((g) => {
    const l = g.peds;
    g.n = l.length; g.atr = l.filter((p) => p["Situação prazo"] === "Atrasado").length; g.risco = l.filter((p) => p["Situação prazo"] === "Em risco").length;
    g.ok = g.n - g.atr - g.risco; g.velho = Math.max(...l.map((p) => p.idade || 0));
    g.uni = soma(l, "Qtde Uni"); g.sku = soma(l, "Qtde SKU"); g.vol = soma(l, "Qtde Volume"); g.corte = l.filter(ehCorte).length;
    g.acima48 = l.filter((p) => (p.idade || 0) > 48).length;
  });
  return { peds, grupos, fk };
}
// Abre a aba Pedidos com um filtro vindo daqui (texto exibido + função), além dos filtros nativos de etapa/prazo/corte.
function abrePedidosFn(txt, fn, { status = "TODOS", prazo = "TODOS", corte = false } = {}) {
  Object.assign(S.ped, { busca: "", status, prazo, mud: "TODOS", transp: "TODOS", wms: "TODOS", corte, canais: null, centros: null, pag: 0, extra: { txt, fn } });
  $("#ped-busca").value = "";
  $('.abas button[data-aba="pedidos"]').click();
}
function matAbre(chave, { etapa, prazo, corte, faixa, acima } = {}) {
  const fk = MAT_AGR[S.mat.agr][1], fx = faixa != null ? matFaixas()[faixa] : null;
  const partes = [chave == null ? TIPO_NOME[S.mat.tipo] : chave];
  if (S.mat.deps.length && S.mat.agr !== "deposito" && S.mat.agr !== "canal_deposito") partes.push(`dep. ${S.mat.deps.join(", ")}`);
  if (fx) partes.push(`idade ${fx.nome}`);
  if (acima != null) partes.push(`idade acima de ${acima} h`);
  if (!etapa && !prazo && !corte && !fx && acima == null) partes.push("em aberto");
  abrePedidosFn(partes.join(" · "), (p) => aberto(p) && matOk(p) && (chave == null || fk(p) === chave) && (!fx || fx.ok(p.idade || 0)) && (acima == null || (p.idade || 0) > acima),
    { status: etapa || "TODOS", prazo: prazo || "TODOS", corte: !!corte });
}
function renderMat() {
  S.mat ??= { tipo: "TODOS", deps: [], agr: "tipo" };
  const sec = $(".mat");
  if (!S.dash.pedidos_abertos) { sec.hidden = true; return; }
  sec.hidden = false;
  // controles
  $("#mat-tipo").innerHTML = ["TODOS", "PA", "Peças"].map((t) => `<button type="button" data-tipo="${t}" aria-pressed="${S.mat.tipo === t}">${TIPO_NOME[t]}</button>`).join("");
  $("#mat-agr").innerHTML = Object.entries(MAT_AGR).map(([k, [n]]) => `<option value="${k}"${S.mat.agr === k ? " selected" : ""}>${n}</option>`).join("");
  const base = filtra(T.pedidos).filter(aberto), cont = {};
  base.forEach((p) => { const d = String(p["Depósito"] || "?"); cont[d] = (cont[d] || 0) + 1; });
  const deps = Object.keys(cont).filter((d) => S.mat.tipo === "TODOS" || tipoDe({ "Depósito": d }) === S.mat.tipo)
    .sort((a, b) => (TIPO_ORD[tipoDe({ "Depósito": a })] - TIPO_ORD[tipoDe({ "Depósito": b })]) || a.localeCompare(b));
  S.mat.deps = S.mat.deps.filter((d) => deps.includes(d));
  $("#mat-deps").innerHTML = `<span class="rot">Depósitos:</span>${deps.map((d) => `<button type="button" data-dep="${esc(d)}" aria-pressed="${S.mat.deps.includes(d)}">${esc(d)} ${tagTipo(tipoDe({ "Depósito": d }))}<small>${fmt(cont[d])}</small></button>`).join("")}${S.mat.deps.length ? `<button type="button" class="link" data-dep-limpa="1">limpar (todos)</button>` : `<small class="rot">· nenhum marcado = todos</small>`}`;

  const { grupos } = matDados();
  if (!grupos.length) { ["#mat-cards", "#mat-barras", "#mat-aging", "#mat-etapas", "#mat-carga"].forEach((s) => ($(s).innerHTML = `<div class="vazio">Sem pedidos em aberto para este filtro</div>`)); return; }
  const corG = (g) => (S.mat.agr.startsWith("canal") ? CORES_CANAL[g.canal] : g.tipo === "PA" ? "var(--s-ecom)" : g.tipo === "Peças" ? "var(--s-garantia)" : "var(--axis)");
  // 1. cartões
  $("#mat-cards").innerHTML = grupos.map((g, i) => `<article class="mat-card" style="--cor:${corG(g)}">
      <h3><span class="clk" data-g="${i}">${esc(g.chave)}</span>${S.mat.agr === "tipo" ? "" : tagTipo(g.tipo)}</h3>
      <div><span class="num-g clk" data-g="${i}" title="Ver os pedidos em aberto">${fmt(g.n)}</span> <small>em aberto</small></div>
      <div class="barra-p" title="no prazo ${fmt(g.ok)} · em risco ${fmt(g.risco)} · atrasados ${fmt(g.atr)}"><i style="width:${(g.ok / g.n) * 100}%;background:var(--good)"></i><i style="width:${(g.risco / g.n) * 100}%;background:var(--warning)"></i><i style="width:${(g.atr / g.n) * 100}%;background:var(--critical)"></i></div>
      <div class="linhas">
        <span>Atrasados</span><b class="clk" data-g="${i}" data-prazo="Atrasado" style="color:${g.atr ? "var(--critical)" : ""}">${fmt(g.atr)} · ${fmtPct(g.atr / g.n)}</b>
        <span>Em risco</span><b class="clk" data-g="${i}" data-prazo="Em risco">${fmt(g.risco)}</b>
        <span>Acima de 48 h</span><b class="clk" data-g="${i}" data-acima="48">${fmt(g.acima48)}</b>
        <span>Mais antigo</span><b>${fmtHoras(g.velho)}</b>
        <span>Com corte</span><b class="clk" data-g="${i}" data-corte="1">${fmt(g.corte)}</b>
        <span>Unidades · SKUs</span><b>${fmt(g.uni)} · ${fmt(g.sku)}</b>
      </div></article>`).join("");
  // 2. fila por etapa (barras empilhadas; clique no segmento = grupo + etapa)
  const et = MAT_ETAPAS(), cats = grupos.map((g) => g.chave);
  barrasH($("#mat-barras"), { cats, series: et.map((e, j) => ({ nome: ROT_CURTO[e] || e, etapa: e, cor: MAT_COR_ETAPA[j % 4], valores: grupos.map((g) => g.peds.filter((p) => p["Status Cockpit"] === e).length) })),
    aoClicar: (cat, serie) => matAbre(cat, { etapa: serie ? et.find((e) => (ROT_CURTO[e] || e) === serie) : undefined }) });
  // 3. idade (aging)
  const fxs = matFaixas();
  barrasH($("#mat-aging"), { cats, series: fxs.map((f) => ({ nome: f.nome, cor: f.cor, valores: grupos.map((g) => g.peds.filter((p) => f.ok(p.idade || 0)).length) })),
    aoClicar: (cat, serie) => matAbre(cat, serie ? { faixa: fxs.findIndex((f) => f.nome === serie) } : {}) });
  // 4. onde está parado: grupo × etapa
  const cel = (g, e) => { const l = g.peds.filter((p) => p["Status Cockpit"] === e), a = l.filter((p) => p["Situação prazo"] === "Atrasado").length;
    return { n: l.length, a, med: mediana(l.map((p) => p.parado).filter((v) => v != null)) }; };
  S.matCopia = [["Grupo", "Tipo", "Em aberto", "Atrasados", "% atrasados", "Em risco", "Mais antigo (h)", ...et.map((e) => ROT_CURTO[e] || e), "Com corte", "Unidades", "SKUs", "Volumes"]];
  const linhasEt = grupos.map((g, i) => {
    const cs = et.map((e) => cel(g, e));
    S.matCopia.push([g.chave, g.tipo, g.n, g.atr, fmtPct(g.atr / g.n), g.risco, Math.round(g.velho), ...cs.map((c) => c.n), g.corte, g.uni, g.sku, g.vol]);
    return `<tr><td><span class="clk" data-g="${i}">${esc(g.chave)}</span></td>${cs.map((c, j) => c.n
      ? `<td class="num clk${c.a ? " crit" : ""}" data-g="${i}" data-etapa="${esc(et[j])}" title="Ver os pedidos">${fmt(c.n)}<span class="sub">${c.a ? `${fmt(c.a)} atras. · ` : ""}parado ${fmtHoras(c.med)}</span></td>` : `<td class="num">–</td>`).join("")}
      <td class="num clk" data-g="${i}"><b>${fmt(g.n)}</b><span class="sub">${fmt(g.atr)} atras.</span></td></tr>`;
  });
  const totEt = et.map((e) => grupos.reduce((a, g) => a + g.peds.filter((p) => p["Status Cockpit"] === e).length, 0));
  const gargalo = et[totEt.indexOf(Math.max(...totEt))];
  $("#mat-etapas").innerHTML = `<p class="mat-nota">Maior fila: <b>${esc(ROT_CURTO[gargalo] || gargalo)}</b> (${fmt(Math.max(...totEt))} pedidos). Em vermelho, células com pedidos atrasados.</p>
    <div class="tabela-wrap"><table class="t"><thead><tr><th>${esc(MAT_AGR[S.mat.agr][0])}</th>${et.map((e) => `<th class="num">${esc(ROT_CURTO[e] || e)}</th>`).join("")}<th class="num">Total</th></tr></thead>
    <tbody>${linhasEt.join("")}</tbody>
    <tfoot><tr><th>Total</th>${totEt.map((v, j) => `<th class="num clk" data-etapa="${esc(et[j])}">${fmt(v)}</th>`).join("")}<th class="num clk" data-todos="1">${fmt(totEt.reduce((a, b) => a + b, 0))}</th></tr></tfoot></table></div>`;
  // 5. corte e carga
  const tot = (k) => grupos.reduce((a, g) => a + g[k], 0);
  $("#mat-carga").innerHTML = `<div class="tabela-wrap"><table class="t"><thead><tr><th>${esc(MAT_AGR[S.mat.agr][0])}</th><th class="num">Em aberto</th><th class="num">Com corte</th><th class="num">% corte</th><th class="num">Unidades</th><th class="num">SKUs</th><th class="num">Volumes</th><th class="num">Uni./pedido</th><th class="num">SKUs/pedido</th></tr></thead>
    <tbody>${grupos.map((g, i) => `<tr><td><span class="clk" data-g="${i}">${esc(g.chave)}</span></td><td class="num clk" data-g="${i}">${fmt(g.n)}</td>
      <td class="num${g.corte ? " clk crit" : ""}" ${g.corte ? `data-g="${i}" data-corte="1"` : ""}>${fmt(g.corte)}</td><td class="num">${fmtPct(g.corte / g.n)}</td>
      <td class="num">${fmt(g.uni)}</td><td class="num">${fmt(g.sku)}</td><td class="num">${fmt(g.vol)}</td><td class="num">${nf1.format(g.uni / g.n)}</td><td class="num">${nf1.format(g.sku / g.n)}</td></tr>`).join("")}</tbody>
    <tfoot><tr><th>Total</th><th class="num">${fmt(tot("n"))}</th><th class="num${tot("corte") ? " clk" : ""}" data-corte-todos="1">${fmt(tot("corte"))}</th><th class="num">${fmtPct(tot("corte") / tot("n"))}</th><th class="num">${fmt(tot("uni"))}</th><th class="num">${fmt(tot("sku"))}</th><th class="num">${fmt(tot("vol"))}</th><th class="num">${nf1.format(tot("uni") / tot("n"))}</th><th class="num">${nf1.format(tot("sku") / tot("n"))}</th></tr></tfoot></table></div>`;
  S.matGrupos = grupos;
}
$(".mat").addEventListener("click", (e) => {
  const t = e.target;
  const bt = t.closest("button[data-tipo]");
  if (bt) { S.mat.tipo = bt.dataset.tipo; S.mat.deps = []; renderMat(); return; }
  const bd = t.closest("button[data-dep]");
  if (bd) { const d = bd.dataset.dep, i = S.mat.deps.indexOf(d); i < 0 ? S.mat.deps.push(d) : S.mat.deps.splice(i, 1); renderMat(); return; }
  if (t.closest("[data-dep-limpa]")) { S.mat.deps = []; renderMat(); return; }
  if (t.closest("#mat-copiar")) { copiaMatriz(S.matCopia || [], `Produto Acabado × Peças · ${TIPO_NOME[S.mat.tipo]} · por ${MAT_AGR[S.mat.agr][0]} · base ${fmtDataHora(S.dash.meta.data_extracao)}`, "Resumo copiado. Cole no Excel ou no e-mail (Ctrl+V).", "pa_pecas.csv"); return; }
  const c = t.closest(".clk");
  if (!c || !c.closest("#mat-cards, #mat-etapas, #mat-carga")) return;
  const d = c.dataset, chave = d.g != null ? S.matGrupos[+d.g].chave : null;
  if (d.corteTodos) return matAbre(null, { corte: true });
  matAbre(chave, { etapa: d.etapa, prazo: d.prazo, corte: !!d.corte, faixa: d.faixa != null ? +d.faixa : undefined, acima: d.acima != null ? +d.acima : undefined });
});
$("#mat-agr").addEventListener("change", (e) => { S.mat.agr = e.target.value; renderMat(); });
function renderWms() {
  if (!T.acompWms.length) { $("#pivots-wms").innerHTML = `<div class="vazio">Esta base foi publicada antes da dinâmica por status do WMS. Ela aparece na próxima base publicada.</div>`; return; }
  renderPivots($("#pivots-wms"), "wms");
}
function renderPivots(cont, modo) {
  const canais = S.dash.regras.ordem_canais.filter((c) => S.filtros.canal === "TODOS" || c === S.filtros.canal);
  cont.innerHTML = canais.map((c) => CockpitPivot.secaoHtml({
    canal: c, p: dadosPivot(c, modo), modo, hoje: T.hoje, cadastro: ehCadastro(c), baseTxt: fmtDataHora(S.dash.meta.data_extracao),
    sap: modo === "cockpit" ? sapPivot(c) : null, sapLink: true,
    acoes: `<div style="display:flex;gap:6px">
          <button class="btn" data-tabela="${c}" aria-label="Copiar a dinâmica de ${c} como tabela"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="1.5"/><path d="M3 8h14M3 12h14M8 4v12"/></svg>Copiar tabela</button>
          <button class="btn so-desktop" data-copiar="${c}">Copiar imagem</button>
          <button class="btn" data-png="${c}" aria-label="Baixar imagem de ${c}">PNG</button>
        </div>`,
  })).join("");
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
  todas = todas.map((r) => r.map(celulaSegura));      // colar no Excel também executaria fórmula
  const tsv = todas.map((r) => r.join("\t")).join("\r\n");
  const html = `<table><caption>${esc(legendaTab)}</caption>${todas.map((r, i) =>
    `<tr>${r.map((c, j) => (i === 0 || i === todas.length - 1 ? `<th>${esc(c)}</th>` : j ? `<td>${esc(c)}</td>` : `<td>${esc(c)}</td>`)).join("")}</tr>`).join("")}</table>`;
  try {
    if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([tsv], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
    else await navigator.clipboard.writeText(tsv);
    toast(msgOk);
  } catch {
    try { await navigator.clipboard.writeText(tsv); toast("Tabela copiada."); }
    catch { baixa(new Blob(["\ufeff" + todas.map((r) => r.join(";")).join("\r\n")], { type: "text/csv" }), nomeCsv); toast("Cópia bloqueada. Tabela baixada em CSV."); }
  }
}

// desenha a dinâmica em canvas (para colar no WhatsApp)
function canvasPivot(canal, modo = "cockpit") {
  const p = dadosPivot(canal, modo);
  return canvasTabela({
    titulo: modo === "wms" ? `${canal} · status WMS` : canal,
    cab: [`DATA ${fmtDiaLongo(T.hoje)}`, ...p.st, "Total Geral"],
    corpo: p.linhas.map((l) => [fmtDiaCurto(l.d), ...l.v.map((v) => (v ? fmt(v) : "")), fmt(l.v.reduce((a, b) => a + b, 0))]),
    total: ["Total Geral", ...p.totCol.map(fmt), fmt(p.total)],
    rodape: `Base Senior WMS extraída em ${fmtDataHora(S.dash.meta.data_extracao)} · Cockpit Logístico`,
  });
}
// matrizes de texto -> imagem (também usada por Navegantes)
function canvasTabela({ titulo, cab, corpo, total, rodape }) {
  const esc2 = 2, fonte = '13px "Fira Sans", "Segoe UI", system-ui, sans-serif', fonteB = 'bold 13px "Fira Sans", "Segoe UI", system-ui, sans-serif';
  const c = document.createElement("canvas"), x = c.getContext("2d");
  const mede = (f, ts) => { x.font = f; return Math.max(...ts.map((t) => x.measureText(t).width + 22)); };
  const larg = cab.map((h, i) => Math.max(i === 0 ? 110 : 70, mede('bold 11.5px "Fira Sans", "Segoe UI", system-ui, sans-serif', [h]), mede(fonteB, [...corpo.map((l) => l[i]), total[i]])));
  x.font = '11px "Fira Sans", "Segoe UI", system-ui, sans-serif';
  const falta = x.measureText(rodape).width + 20 - larg.reduce((a, b) => a + b, 0);
  if (falta > 0) larg.forEach((_, i) => { larg[i] += falta / larg.length; });   // poucas colunas: o rodapé não é cortado
  const W = larg.reduce((a, b) => a + b, 0), hT = 40, hC = 30, hL = 26;
  const H = hT + hC + (corpo.length + 1) * hL + 24;
  c.width = W * esc2; c.height = H * esc2; x.scale(esc2, esc2);
  x.fillStyle = "#ffffff"; x.fillRect(0, 0, W, H);
  const gr = x.createLinearGradient(0, 0, W, hT);
  gr.addColorStop(0, "#0A2F6E"); gr.addColorStop(.58, "#1857C8"); gr.addColorStop(1, "#2FA4E7");
  x.fillStyle = gr; x.fillRect(0, 0, W, hT);
  x.fillStyle = "#fff"; x.font = 'bold 18px "Fira Sans", "Segoe UI", system-ui, sans-serif'; x.textAlign = "center"; x.textBaseline = "middle";
  x.fillText(titulo, W / 2, hT / 2);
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
  x.fillText(rodape, 10, H - 11);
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
      toast("Imagem copiada.");
    } catch { baixa(await blobDe(canvasPivot(b.dataset.copiar, modo)), nome(b.dataset.copiar)); toast("Cópia bloqueada. Imagem baixada."); }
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
  toast("Mensagem copiada.");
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
  renderColeta();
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
  $("#tmix-sub").textContent = `Pedidos desta base por canal e centro (o número menor é quantos ainda estão em aberto). O canal vem do centro (o depósito só quando o centro não está na regra). Fatias abaixo de 1% da coluna ficam destacadas para conferência.`;
  $("#t-tmix").innerHTML = `<div class="tabela-wrap"><table class="t tmix"><thead><tr><th>Transportadora</th>${colunas.map((k) => { const [c, x] = k.split("|");
    return `<th class="num"><small>${esc(NOME_CANAL[c] || c)}</small>${esc(x)}</th>`; }).join("")}<th class="num">Total</th></tr></thead><tbody>
    ${transps.map((t) => `<tr><td>${esc(t)}</td>${colunas.map((k) => { const v = val(t, k, "pedidos"), ab = val(t, k, "abertos");
      if (!v) return `<td class="num zero">–</td>`;
      const pct = totK[k] ? v / totK[k] : 0, [c, x] = k.split("|");
      return `<td class="num ${pct < 0.01 ? "raro" : ""}" ${ab ? `data-t="${esc(t)}" data-c="${c}" data-x="${esc(x)}" tabindex="0" role="button"` : ""}
        title="${esc(t)} · ${esc(NOME_CANAL[c] || c)} ${esc(x)}: ${fmt(v)} pedidos (${nf1.format(pct * 100)}% da coluna), ${fmt(ab)} em aberto">${fmt(v)}${ab ? `<small>${fmt(ab)}</small>` : ""}</td>`; }).join("")}
      <td class="num tot">${fmt(totT[t])}</td></tr>`).join("")}</tbody></table></div>`;
}
// ---------------------------------------------------------------- prazo de coleta (Faturado em → Expedido em)
// Fonte: `coleta` do dashboard.json (linhas compactas canal/centro/depósito/transportadora/minutos/pedidos);
// mediana e p90 são recalculadas aqui para respeitar os filtros do topo (não se somam entre grupos).
const expandeMin = (l) => { const v = []; for (const [m, n] of l) for (let i = 0; i < n; i++) v.push(m); return v.sort((a, b) => a - b); };
function coletaResumo() {
  const c = S.dash.coleta, d = c.dims, alvo = c.alvo_horas * 60;
  const ok = (r) => (S.filtros.canal === "TODOS" || d.Canal[r[0]] === S.filtros.canal) &&
    (S.filtros.centro === "TODOS" || d.Centro[r[1]] === S.filtros.centro) && (S.filtros.deposito === "TODOS" || d["Depósito"][r[2]] === S.filtros.deposito);
  const por = new Map();
  const add = (tipo) => (r) => { if (!ok(r)) return; const nome = d.Transportadora[r[3]]; const o = por.get(nome) || { nome, exp: [], ag: [] }; o[tipo].push([r[4], r[5]]); por.set(nome, o); };
  c.expedidos.forEach(add("exp")); c.aguardando.forEach(add("ag"));
  return [...por.values()].map((o) => {
    const e = expandeMin(o.exp), a = expandeMin(o.ag);
    return { nome: o.nome, nExp: e.length, med: e.length ? quantil(e, 0.5) / 60 : null, p90: e.length ? quantil(e, 0.9) / 60 : null,
      nAg: a.length, agMed: a.length ? quantil(a, 0.5) / 60 : null, agMax: a.length ? a[a.length - 1] / 60 : null, acima: a.filter((m) => m > alvo).length };
  }).sort((x, y) => y.acima - x.acima || (y.p90 ?? -1) - (x.p90 ?? -1) || y.nAg - x.nAg || x.nome.localeCompare(y.nome, "pt-BR"));
}
const fmtAlvo = (h) => `${nf.format(h)} h`;
function pillHoras(h, alvo) {
  if (h == null) return "–";
  const [cor, rot] = h > 2 * alvo ? ["var(--critical)", "acima de 2× o alvo"] : h > alvo ? ["var(--serious)", "acima do alvo"] : ["var(--good)", "dentro do alvo"];
  return `<span class="pill" title="${rot} (${fmtHoras(alvo)})"><i style="background:${cor}"></i>${fmtHoras(h)}</span>`;
}
function renderColeta() {
  const c = S.dash.coleta;
  if (!c) { $("#g-coleta").innerHTML = ""; $("#coleta-nota").innerHTML = ""; $("#t-coleta").innerHTML = `<div class="vazio">Disponível a partir da próxima base publicada.</div>`; return; }
  const alvo = c.alvo_horas, l = coletaResumo();
  const top = l.filter((x) => x.nAg > 0).slice(0, 12);
  $("#coleta-sub").textContent = `Tempo do faturamento à expedição, da pior para a melhor (mais pedidos esperando acima de ${fmtAlvo(alvo)}, depois maior p90)`;
  barrasH($("#g-coleta"), { cats: top.map((x) => x.nome), unidade: "aguardando coleta",
    series: [{ nome: `Aguardando acima de ${fmtAlvo(alvo)}`, cor: "var(--critical)", valores: top.map((x) => x.acima) },
             { nome: `Aguardando até ${fmtAlvo(alvo)}`, cor: "var(--a2)", valores: top.map((x) => x.nAg - x.acima) }],
    aoClicar: (nome) => abrePedidosDe(nome, "5. Faturado") });
  if (!top.length) $("#g-coleta").innerHTML = `<div class="vazio">Nenhum pedido faturado aguardando coleta neste filtro.</div>`;
  const ini = c.janela && c.janela.inicio;
  $("#coleta-nota").innerHTML = [
    `<div><b>Expedidos</b>: pedidos da base com faturamento e expedição${ini ? ` (faturados desde ${fmtDiaISO(ini)})` : ""}. <b>Aguardando</b>: faturados ainda sem expedição, idade até a extração (${fmtDataHora(S.dash.meta.data_extracao)}). Alvo de coleta: <b>${fmtAlvo(alvo)}</b> (<code>coleta_alvo_horas</code>).</div>`,
    `<div>O PROPRIO (transferências e retiradas) fica de fora: veja a aba Transferências.${top.length < l.filter((x) => x.nAg > 0).length ? " O gráfico mostra as 12 primeiras; a tabela traz todas." : ""}</div>`,
    c.inconsistentes ? `<div class="aviso">${fmt(c.inconsistentes)} pedido${c.inconsistentes === 1 ? "" : "s"} com expedição antes do faturamento no WMS ficaram fora da conta.</div>` : "",
  ].join("");
  const maxP = Math.max(1, ...l.map((x) => x.p90 || 0));
  $("#t-coleta").innerHTML = l.length ? `<div class="tabela-wrap" style="max-height:420px"><table class="t"><thead><tr>
    <th>Transportadora</th><th class="num">Expedidos</th><th class="num">Mediana</th><th class="num">p90</th>
    <th class="num">Aguardando</th><th class="num">Idade mediana</th><th class="num">Maior espera</th><th class="num">Acima de ${fmtAlvo(alvo)}</th></tr></thead><tbody>
    ${l.map((x) => `<tr class="clicavel" tabindex="0" data-transp="${esc(x.nome)}" title="Ver os pedidos faturados aguardando coleta desta transportadora"><td>${esc(x.nome)}</td>
      <td class="num">${fmt(x.nExp)}</td><td class="num">${fmtHoras(x.med)}</td>
      <td class="num"><div class="barra-cel">${pillHoras(x.p90, alvo)}<i style="width:${((x.p90 || 0) / maxP) * 70}px"></i></div></td>
      <td class="num">${fmt(x.nAg)}</td><td class="num">${fmtHoras(x.agMed)}</td><td class="num">${pillHoras(x.agMax, alvo)}</td>
      <td class="num">${x.acima ? `<b class="sev-txt late">${fmt(x.acima)}</b>` : "0"}</td></tr>`).join("")}
    </tbody></table></div>` : `<div class="vazio">Sem pedidos faturados para este filtro.</div>`;
}
$("#t-coleta").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-transp]"); if (tr) abrePedidosDe(tr.dataset.transp, "5. Faturado"); });
$("#t-coleta").addEventListener("keydown", (e) => { const tr = e.target.closest("tr[data-transp]"); if (tr && e.key === "Enter") abrePedidosDe(tr.dataset.transp, "5. Faturado"); });

function abrePedidosDe(transp, etapa = "TODOS", canal = null, centro = null) {
  if (canal) S.filtros = { canal, centro: centro || "TODOS", deposito: "TODOS" };
  Object.assign(S.ped, { busca: "", status: etapa, prazo: "TODOS", mud: "TODOS", transp, wms: "TODOS", corte: false, canais: null, centros: null, pag: 0, extra: null });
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
    cont.innerHTML = `<div class="vazio">Ainda não há base de cubagem.<br>Importe a exportação <b>Acompanhamento Saída por Nota Fiscal</b> do Senior WMS${MODO_CONSULTA() ? " (peça a quem atualiza o painel no computador)" : " com <b>Importar base › Cubagem (WMS)</b> ou arrastando o arquivo"}. Ela é reconhecida pela coluna <b>Cubagem (m³)</b> e basta ser importada cerca de 1 vez por dia.</div>`;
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
  ["Onda", "Onda"], ["Carga", "Carga"], ["Qtde Volume", "Vol."], [REF, "Data ref."],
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
    (!f.canais || f.canais.includes(p.Canal)) && (!f.centros || f.centros.includes(p.Centro)) &&
    (!f.corte || ehCorte(p)) && (!f.extra || f.extra.fn(p)) &&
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
  $("#ped-status").innerHTML = `<option value="TODOS">Todas as etapas</option>` + st.map((s) => `<option ${s === S.ped.status ? "selected" : ""}>${esc(s)}</option>`).join("");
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
  $("#ped-sub").innerHTML = `${fmt(l.length)} pedidos · idade calculada até a extração (${fmtDataHora(S.dash.meta.data_extracao)}) a partir da <span title="${esc(DICA_REF)}">${ROT_REF}</span>${sapPendentesTexto(S.filtros.canal)}${filtroVisaoTxt() ? ` · filtro vindo da Visão: <b>${esc(filtroVisaoTxt())}</b> <button type="button" class="link" data-limpa-vis="1">remover</button>` : ""}${S.ped.extra ? ` · filtro vindo do Acompanhamento: <b>${esc(S.ped.extra.txt)}</b> <button type="button" class="link" data-limpa-extra="1">remover</button>` : ""}`;
  const cel = (p, k) => {
    const v = p[k];
    if (k === "limite") return `<td>${prazoPill(p)}</td>`;
    if (k === "Mudança") return `<td>${mudPill(p)}</td>`;
    if (k === "idade" || k === "parado") return `<td class="num">${fmtHoras(v)}</td>`;
    if (k === REF) return `<td title="${esc(`${p.Canal === "E-COMMERCE" || !ehCadastro(p.Canal) ? "Emitido em (sem hora)" : "Cadastrada em"}${p["Cadastrada em"] ? ` · cadastro ${fmtDataHoraCompleta(p["Cadastrada em"])}` : ""}`)}">${fmtRef(refDe(p))}</td>`;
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
    `<th data-ord="${k}" ${k === REF ? `title="${esc(ROT_REF + ". " + DICA_REF)}"` : ""} class="${["Qtde Volume", "idade", "parado"].includes(k) ? "num" : ""}">${r}${S.ped.ord === k ? (S.ped.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
    <tbody>${pg.map((p, i) => `<tr class="clicavel" tabindex="0" data-i="${i}" aria-label="Ver detalhe do pedido ${esc(p["Pedido de Venda"])}">${colsPed.map(([k]) => cel(p, k)).join("")}</tr>`).join("") || `<tr><td colspan="${colsPed.length}" class="vazio">Nenhum pedido encontrado</td></tr>`}</tbody></table></div>
    <div class="pag"><span>Página ${S.ped.pag + 1} de ${pags}</span><div><button class="btn" data-p="-1" ${S.ped.pag === 0 ? "disabled" : ""}>Anterior</button><button class="btn" data-p="1" ${S.ped.pag >= pags - 1 ? "disabled" : ""}>Próxima</button></div></div>`;
}
$("#ped-sub").addEventListener("click", (e) => {
  if (e.target.closest("[data-limpa-vis]")) { S.ped.canais = S.ped.centros = null; S.ped.pag = 0; renderPedidos(); }
  if (e.target.closest("[data-limpa-extra]")) { S.ped.extra = null; S.ped.pag = 0; renderPedidos(); }
});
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

// ============================================================ SAP: dados derivados do sap.json
const SAP_ST_PADRAO = { pendente: "0. Pendente de integração no WMS", bloqueada: "Bloqueada no SAP", fora_periodo: "Fora do período da base WMS", no_wms: "Integrada no WMS", sem_base_wms: "Sem base WMS para cruzar" };
const SAP_SM_PADRAO = { C: "Concluído", A: "Aberto (não faturado)", sem: "Sem VL06O" };
const sapStatus = () => ({ ...SAP_ST_PADRAO, ...((S.sap && S.sap.meta.config && S.sap.meta.config.status) || {}) });
const sapSm = () => ({ ...SAP_SM_PADRAO, ...((S.sap && S.sap.meta.config && S.sap.meta.config.status_sm) || {}) });
let sapMemo = null;
function sapD() {
  if (!S.sap) return null;
  if (sapMemo && sapMemo.fonte === S.sap) return sapMemo;
  const m = { fonte: S.sap, rem: [], resumo: [], mapa: [], tf: new Map(), cfg: S.sap.meta.config || {} };
  const z = S.sap.zsd042;
  if (z && S.sap.meta.zsd042) {
    const ref = dtBR(S.sap.meta.zsd042.data_extracao).getTime();
    m.rem = objs(z.remessas);
    m.rem.forEach((r) => { r.idade = r["Criada em"] ? (ref - dtBR(r["Criada em"]).getTime()) / 3600e3 : null; r.inc = r.Incoterm || null; });
    m.resumo = objs(z.resumo);
    m.mapa = z.mapa_centros ? objs(z.mapa_centros) : [];
  }
  if (S.sap.transferencias) objs(S.sap.transferencias).forEach((t) => m.tf.set(t.Chave, t));
  return (sapMemo = m);
}
// resumo (canal × situação) respeitando o filtro de canal
function sapContagem(canal) {
  const sd = sapD(), st = sapStatus();
  const out = { pend: 0, bloq: 0, fora: 0, ok: 0, semBase: 0 };
  if (!sd) return out;
  for (const r of sd.resumo) {
    if (canal !== "TODOS" && r.Canal !== canal) continue;
    const k = r["Status SAP"] === st.pendente ? "pend" : r["Status SAP"] === st.bloqueada ? "bloq" : r["Status SAP"] === st.fora_periodo ? "fora" : r["Status SAP"] === st.no_wms ? "ok" : "semBase";
    out[k] += r.remessas;
  }
  return out;
}
// contagem do rodapé SAP da dinâmica (null = sem ZSD042: a dinâmica omite a linha)
function sapPivot(canal) {
  const sd = sapD();
  return !sd || !S.sap.zsd042 ? null : sapContagem(canal);
}
function sapPendentesTexto(canal) {
  const sd = sapD();
  if (!sd || !S.sap.zsd042 || !S.sap.zsd042.cobertura.cruzado_com_wms) return "";
  const c = sapContagem(canal);
  return c.pend ? ` · <a href="#sap" data-sap-canal="${esc(canal)}">${fmt(c.pend)} remessa${c.pend === 1 ? "" : "s"} liberada${c.pend === 1 ? "" : "s"} no SAP ainda não ${c.pend === 1 ? "chegou" : "chegaram"} ao WMS</a>` : "";
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-sap-canal]");
  if (!a) return;
  e.preventDefault();
  if (a.dataset.sapCanal) S.filtros = { canal: a.dataset.sapCanal, centro: "TODOS", deposito: "TODOS" };
  montaFiltros();
  $('.abas button[data-aba="sap"]').click();
});

// ============================================================ TRANSFERÊNCIAS (O PROPRIO)
const TF = { busca: "", sit: "ABERTAS", inc: "TODOS", sm: "TODOS", ord: "idade", dir: -1, pagina: [], filtrada: [] };
const filtraTf = (arr) => arr.filter((r) =>
  (S.filtros.centro === "TODOS" || r.Centro === S.filtros.centro) &&
  (S.filtros.deposito === "TODOS" || r["Depósito"] === S.filtros.deposito));
const SM_COR = { C: "var(--good)", A: "var(--warning)", S: "var(--axis)" };
const DICA_SAIDA = "Data da saída de mercadorias: é a 'Data SM' da VL06O quando o status da SM é C (concluído). Em A (aberto) a saída ainda não aconteceu; veja a Data SM (planejada).";
const DICA_INC = "Incoterm da remessa, vindo da ZSD042 (pela Remessa).";

// cruza cada transferência do WMS (Pedido de Venda) com a remessa do SAP: SM, data, destino, incoterm
function cruzaTransfSap() {
  const sd = sapD(), smr = sapSm();
  const cod = { [smr.C]: "C", [smr.A]: "A" };
  for (const t of T.transf) {
    const s = sd ? sd.tf.get(chaveDoc(t["Pedido de Venda"])) : null;
    t.sm = s ? (cod[s.SM] || "S") : null;
    t.smTxt = s ? s.SM : null;
    t.dataSm = s ? s["Data SM"] : null; t.saida = s ? s["Saída Mercads."] : null;
    t.inc = s ? s.Incoterm : null; t.fob = !!(s && s.FOB);
    t.centroVl = s ? s["Centro VL06O"] : null; t.depVl = s ? s["Depósito VL06O"] : null;
    t.destino = t.centroVl ? `${t.centroVl} / ${t.depVl ?? "–"}` : null;
  }
  return sd;
}
function renderTransf() {
  renderTfPlano();
  if (!S.dash.transferencias) { $("#t-tf").innerHTML = `<div class="vazio">Transferências não publicadas nesta base. Reprocesse com o pipeline atual.</div>`; $("#tf-kpis").innerHTML = ""; return; }
  cruzaTransfSap();
  const vl = S.sap && S.sap.meta.vl06o;
  const st = S.dash.regras.status_no_acompanhamento;
  const todas = filtraTf(T.transf);
  const abertas = todas.filter((t) => st.includes(t["Status Cockpit"]));
  const exp = todas.filter((t) => t["Status Cockpit"] === "6. Expedido");
  const expHoje = exp.filter((t) => t["Expedido em"] && t["Expedido em"].slice(0, 10) === T.hoje).length;
  const op = abertas.filter((t) => st.slice(0, 4).includes(t["Status Cockpit"]));
  const velha = op.reduce((m, t) => Math.max(m, t.idade), 0);
  const nC = todas.filter((t) => t.sm === "C").length, nA = todas.filter((t) => t.sm === "A").length, nS = todas.filter((t) => t.sm === "S").length;
  const nFob = todas.filter((t) => t.fob).length;
  const periodoVl = vl && vl.data_sm_min ? ` · VL06O cobre a Data SM de ${fmtDiaISO(vl.data_sm_min)} a ${fmtDiaISO(vl.data_sm_max)}` : "";
  const kSm = vl
    ? kpi({ rotulo: "Concluídas × Pendentes", valor: `${fmt(nC)} × ${fmt(nA)}`, det: `saída de mercadorias concluída × aberta (não faturada) · ${fmt(nS)} sem VL06O${periodoVl}` })
    : kpi({ rotulo: "Concluídas × Pendentes", valor: "–", det: "VL06O ainda não importada. Exporte no SAP com o script (Baixar scripts SAP) e use Importar base › VL06O (SAP)" });
  const kFob = kpi({ rotulo: "Transferências FOB", valor: S.sap ? fmt(nFob) : "–", acao: "fob",
    det: !S.sap ? "sem dados do SAP: importe a ZSD042 ou a VL06O" : "Incoterm da ZSD042, por remessa" });
  $("#tf-kpis").innerHTML = [
    kpi({ rotulo: "Transferências em aberto", valor: fmt(abertas.length), hero: true, det: `${fmt(op.length)} ainda não faturadas · ${fmt(abertas.length - op.length)} faturadas aguardando coleta` }),
    kSm,
    kFob,
    kpi({ rotulo: "Expedidas hoje", valor: fmt(expHoje), det: `${fmt(exp.length)} expedidas na base` }),
    kpi({ rotulo: "Mais antiga não faturada", valor: op.length ? fmtHoras(velha) : "–", det: "desde o cadastro (transferências não têm Emitido em)" }),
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
  renderTfDestino(todas, abertas, exp);
  // filtros da lista que dependem dos dados
  const incs = [...new Set(todas.map((t) => t.inc).filter(Boolean))].sort();
  if (TF.inc !== "TODOS" && TF.inc !== "(sem)" && !incs.includes(TF.inc)) incs.push(TF.inc);
  $("#tf-inc").innerHTML = `<option value="TODOS">Qualquer incoterm</option>${incs.map((i) => `<option ${i === TF.inc ? "selected" : ""}>${esc(i)}</option>`).join("")}<option value="(sem)" ${TF.inc === "(sem)" ? "selected" : ""}>Sem incoterm</option>`;
  $("#tf-inc").title = DICA_INC;
  $("#tf-sm").innerHTML = [["TODOS", "Qualquer status da SM"], ["C", "SM concluída"], ["A", "SM aberta (não faturada)"], ["S", "Sem VL06O"]]
    .map(([v, r]) => `<option value="${v}" ${v === TF.sm ? "selected" : ""}>${r}</option>`).join("");
  renderTfLista(todas, abertas, exp);
}
// "Por origem" com o destino: centro/depósito da VL06O de cada remessa (origem → destino)
function renderTfDestino(todas, abertas, exp) {
  const cont = $("#t-tf-destino");
  if (!S.sap || !S.sap.meta.vl06o) { cont.innerHTML = `<p class="nota">O destino de cada remessa (centro e depósito) vem da VL06O. Importe-a para ver origem → destino. Exporte no SAP com o script (Baixar scripts SAP) e use Importar base › VL06O (SAP).</p>`; return; }
  const m = new Map();
  for (const t of todas) {
    const k = `${t.Centro} / ${t["Depósito"]}→${t.destino || "(sem VL06O)"}`;
    const x = m.get(k) || { o: `${t.Centro} / ${t["Depósito"]}`, d: t.destino || "(sem VL06O)", ab: 0, ex: 0, n: 0 };
    x.n++; if (st5(t)) x.ab++; if (t["Status Cockpit"] === "6. Expedido") x.ex++;
    m.set(k, x);
  }
  const l = [...m.values()].sort((a, b) => b.n - a.n || a.o.localeCompare(b.o));
  cont.innerHTML = `<div class="tabela-wrap" style="max-height:260px"><table class="t"><thead><tr><th>Origem</th><th>Destino (VL06O)</th><th class="num">Em aberto</th><th class="num">Expedidas</th><th class="num">Total</th></tr></thead><tbody>${
    l.map((x) => `<tr><td>${esc(x.o)}</td><td ${x.d.startsWith("(") ? 'class="vazio-cel"' : ""}>→ ${esc(x.d)}</td><td class="num">${fmt(x.ab)}</td><td class="num">${fmt(x.ex)}</td><td class="num">${fmt(x.n)}</td></tr>`).join("")}</tbody></table></div>`;
  function st5(t) { return S.dash.regras.status_no_acompanhamento.includes(t["Status Cockpit"]); }
}
// ---------------------------------------------------------------- planejado × realizado (VL06O)
// Fonte: `vl06o_plano` do sap.json (Data SM × centro × status da SM × transferência do WMS). O centro é o da VL06O,
// o mesmo mostrado como destino em "Por origem"; por isso os filtros de centro/depósito do topo (origem no WMS) não valem aqui.
const TFP = { esc: "todas", centro: "TODOS" };
function renderTfPlano() {
  const cont = $("#t-tfp"), g = $("#g-tfp"), nota = $("#tfp-nota");
  const vlm = S.sap && S.sap.meta.vl06o, p = S.sap && S.sap.vl06o_plano;
  $("#tfp-escopo").hidden = $("#tfp-centro").hidden = !p;
  if (!vlm || !p) {
    g.innerHTML = ""; nota.innerHTML = "";
    cont.innerHTML = `<div class="vazio">${vlm ? "Disponível a partir da próxima importação da VL06O." : "VL06O ainda não importada. Exporte no SAP com o script (Scripts SAP) e use Importar base › VL06O (SAP)."}</div>`;
    return;
  }
  $$("#tfp-escopo button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.esc === TFP.esc));
  const rows = objs(p.cubo).filter((r) => (TFP.esc === "todas" || r.transf) && (r.status === "A" || r.status === "C"));
  const centros = [...new Set(rows.map((r) => r.Centro))].sort();
  if (TFP.centro !== "TODOS" && !centros.includes(TFP.centro)) TFP.centro = "TODOS";
  $("#tfp-centro").innerHTML = `<option value="TODOS">Todos os centros</option>${centros.map((c) => `<option ${c === TFP.centro ? "selected" : ""}>${esc(c)}</option>`).join("")}`;
  const hoje = p.hoje, atrasada = (r) => r.status === "A" && hoje && r.data < hoje;
  const sel = rows.filter((r) => TFP.centro === "TODOS" || r.Centro === TFP.centro);
  const datas = [...new Set(sel.map((r) => r.data))].sort();
  const somaSe = (arr, f) => arr.reduce((a, r) => a + (f(r) ? r.remessas : 0), 0);
  const porDia = (f) => datas.map((d) => somaSe(sel, (r) => r.data === d && f(r)));
  const rot = (d) => `${fmtDiaCurto(d)}${d === hoje ? " (hoje)" : ""}`;
  barrasH(g, { cats: datas.map(rot), unidade: "remessas", series: [
    { nome: "Concluídas (C)", cor: "var(--good)", valores: porDia((r) => r.status === "C") },
    { nome: "Abertas (A)", cor: "var(--warning)", valores: porDia((r) => r.status === "A" && !atrasada(r)) },
    { nome: "Atrasadas (A, Data SM vencida)", cor: "var(--critical)", valores: porDia(atrasada) }] });
  if (!datas.length) g.innerHTML = `<div class="vazio">${TFP.esc === "transf" ? "Nenhuma transferência do WMS (O PROPRIO) encontrada na VL06O." : "Sem remessas na VL06O."}</div>`;
  const tab = centros.map((c) => {
    const x = rows.filter((r) => r.Centro === c);
    const ateHoje = somaSe(x, (r) => hoje && r.data <= hoje), concHoje = somaSe(x, (r) => hoje && r.data <= hoje && r.status === "C");
    return { c, conc: somaSe(x, (r) => r.status === "C"), ab: somaSe(x, (r) => r.status === "A"), atr: somaSe(x, atrasada), ader: ateHoje ? concHoje / ateHoje : null, ateHoje };
  }).sort((a, b) => b.atr - a.atr || b.ab - a.ab || b.conc - a.conc || a.c.localeCompare(b.c));
  const aderPill = (v) => (v == null ? `<span title="Nenhuma remessa com Data SM até hoje">–</span>` : `<span class="pill"><i style="background:${v >= 0.95 ? "var(--good)" : v >= 0.8 ? "var(--warning)" : "var(--critical)"}"></i>${fmtPct(v)}</span>`);
  cont.innerHTML = tab.length ? `<div class="tabela-wrap" style="max-height:340px"><table class="t"><thead><tr><th>Centro (VL06O)</th><th class="num">Concluídas</th><th class="num">Abertas</th><th class="num">Atrasadas</th><th class="num" title="Concluídas ÷ remessas com Data SM até hoje">Aderência</th></tr></thead><tbody>
    ${tab.map((x) => `<tr class="clicavel" tabindex="0" data-centro="${esc(x.c)}" aria-selected="${x.c === TFP.centro}" title="Ver só este centro no gráfico"><td>${esc(x.c)}</td><td class="num">${fmt(x.conc)}</td><td class="num">${fmt(x.ab)}</td>
      <td class="num">${x.atr ? `<b class="sev-txt late">${fmt(x.atr)}</b>` : "0"}</td><td class="num">${aderPill(x.ader)}</td></tr>`).join("")}</tbody></table></div>` : "";
  const nAtr = somaSe(rows, atrasada);
  $("#tfp-sub").textContent = `Remessas por dia da Data SM (planejada) · ${TFP.esc === "transf" ? `só as ${fmt(p.transferencias_wms)} transferências do WMS (O PROPRIO) achadas na VL06O` : "todas as remessas de saída da VL06O"}`;
  nota.innerHTML = [
    `<div>VL06O extraída em <b>${fmtDataHora(vlm.data_extracao)}</b>${vlm.data_sm_min ? `, cobre a Data SM de ${fmtDiaISO(vlm.data_sm_min)} a ${fmtDiaISO(vlm.data_sm_max)}` : ""}. <b>Atrasada</b> = Data SM antes de ${hoje ? fmtDiaLongo(hoje) : "hoje"} com a SM ainda aberta (A): ${fmt(nAtr)} agora. <b>Aderência</b> = concluídas ÷ remessas com Data SM até hoje.</div>`,
    `<div>O centro é o da VL06O (o destino em <i>Por origem</i>); os filtros de centro e depósito do topo, que são a origem no WMS, não se aplicam aqui.</div>`,
  ].join("");
}
$("#tfp-escopo").onclick = (e) => { const b = e.target.closest("button[data-esc]"); if (!b) return; TFP.esc = b.dataset.esc; renderTfPlano(); };
$("#tfp-centro").onchange = (e) => { TFP.centro = e.target.value; renderTfPlano(); };
const tfpLinha = (tr) => { TFP.centro = TFP.centro === tr.dataset.centro ? "TODOS" : tr.dataset.centro; renderTfPlano(); };
$("#t-tfp").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-centro]"); if (tr) tfpLinha(tr); });
$("#t-tfp").addEventListener("keydown", (e) => { const tr = e.target.closest("tr[data-centro]"); if (tr && e.key === "Enter") tfpLinha(tr); });

const smPill = (t) => (t.sm ? `<span class="pill" title="Status da saída de mercadorias na VL06O"><i style="background:${SM_COR[t.sm]}"></i>${esc(t.smTxt)}</span>` : "–");
function tfFiltrada(todas, abertas, exp) {
  const q = TF.busca.trim().toUpperCase();
  let l = (TF.sit === "ABERTAS" ? abertas : TF.sit === "EXPEDIDAS" ? exp : todas).filter((t) =>
    (!q || [t["Pedido de Venda"], t["Nota Fiscal"], t.Carga, t["Status WMS"]].some((v) => String(v ?? "").toUpperCase().includes(q))) &&
    (TF.inc === "TODOS" || (TF.inc === "(sem)" ? !t.inc : t.inc === TF.inc)) &&
    (TF.sm === "TODOS" || t.sm === TF.sm));
  return [...l].sort((a, b) => (a[TF.ord] > b[TF.ord] ? 1 : a[TF.ord] < b[TF.ord] ? -1 : 0) * TF.dir);
}
function renderTfLista(todas, abertas, exp) {
  const l = tfFiltrada(todas, abertas, exp);
  TF.filtrada = l;
  TF.pagina = l.slice(0, 300);
  const filtros = [TF.inc !== "TODOS" ? (TF.inc === "(sem)" ? "sem incoterm" : `incoterm ${TF.inc}`) : "", TF.sm !== "TODOS" ? "SM filtrada" : ""].filter(Boolean).join(" · ");
  $("#tf-sub").textContent = `${fmt(l.length)} transferências${filtros ? ` (${filtros})` : ""}${l.length > 300 ? " · mostrando as 300 primeiras (o CSV leva todas)" : ""} · toque para ver a linha do tempo`;
  if (CELULAR.matches) {
    $("#t-tf").innerHTML = `<div class="ped-cards">${TF.pagina.map((t, i) => `<div class="ped-card" role="button" tabindex="0" data-i="${i}">
      <div class="l1"><b>${esc(t["Pedido de Venda"])}</b><span>${fmtHoras(t.idade)}</span></div>
      <div class="l2"><span>${esc(t["Status Cockpit"])}</span><span>${esc(t.Centro)} / ${esc(t["Depósito"])}${t.destino ? ` → ${esc(t.destino)}` : ""}</span></div>
      <div class="l3"><span>${t.Carga ? `Carga ${esc(t.Carga)}` : "sem carga"}${t.smTxt ? ` · SM ${esc(t.smTxt)}` : ""}${t.inc ? ` · ${esc(t.inc)}` : ""}</span><span>parado ${fmtHoras(t.parado)}</span></div></div>`).join("") || `<div class="vazio">Nenhuma transferência encontrada</div>`}</div>`;
    return;
  }
  const cols = [["Pedido de Venda", "Pedido"], ["Tipo", "Tipo"], ["Centro", "Centro"], ["Depósito", "Dep."], ["destino", "Destino (VL06O)"],
    ["Status Cockpit", "Etapa"], ["Status WMS", "Status WMS"], ["Carga", "Carga"], ["Qtde Volume", "Vol."], ["Cadastrada em", "Cadastro"],
    ["Expedido em", "Expedido"], ["sm", "SM (VL06O)"], ["dataSm", "Data SM"], ["saida", "Saída Mercads."], ["inc", "Incoterm"],
    ["idade", "Idade"], ["parado", "Sem movimento"]];
  const dicas = { saida: DICA_SAIDA, inc: DICA_INC, destino: "Centro / depósito da remessa na VL06O (destino da transferência).", dataSm: "Data SM da VL06O: realizada quando a SM está concluída (C), planejada quando aberta (A).", sm: "C = concluída; A = aberta (ainda não faturada); sem VL06O = remessa não está na VL06O extraída." };
  const num = ["Qtde Volume", "idade", "parado"];
  const cel = (t, k) => {
    const v = t[k];
    if (k === "idade") return `<td class="num">${t["Expedido em"] ? "–" : fmtHoras(v)}</td>`;
    if (k === "parado") return `<td class="num">${t["Expedido em"] ? "–" : fmtHoras(v)}</td>`;
    if (k === "Cadastrada em" || k === "Expedido em") return `<td>${v ? fmtDataHora(v) : "–"}</td>`;
    if (k === "dataSm") return `<td>${v ? fmtDiaISO(v) : "–"}</td>`;
    if (k === "saida") return v ? `<td>${fmtDiaISO(v)}</td>` : `<td class="vazio-cel" title="${esc(DICA_SAIDA)}">–</td>`;
    if (k === "sm") return `<td>${smPill(t)}</td>`;
    if (k === "inc") return `<td ${t.fob ? 'style="font-weight:600"' : ""} title="${esc(t.inc ? "Fonte: ZSD042" : "Sem incoterm (remessa não está na ZSD042)")}">${esc(v ?? "–")}</td>`;
    if (k === "destino") return `<td>${v ? esc(v) : "–"}</td>`;
    if (k === "Qtde Volume") return `<td class="num">${fmt(v)}</td>`;
    if (k === "Status Cockpit") return `<td class="corta" title="${esc(v ?? "")}">${esc(v ?? "")}</td>`;
    return `<td>${esc(v ?? "")}</td>`;
  };
  $("#t-tf").innerHTML = `<div class="tabela-wrap" style="max-height:560px"><table class="t"><thead><tr>${cols.map(([k, r]) =>
    `<th data-ord="${k}" class="${num.includes(k) ? "num" : ""}" ${dicas[k] ? `title="${esc(dicas[k])}"` : ""}>${r}${TF.ord === k ? (TF.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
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
$("#tf-inc").onchange = (e) => { TF.inc = e.target.value; renderTransf(); };
$("#tf-sm").onchange = (e) => { TF.sm = e.target.value; renderTransf(); };
// card FOB: abre (ou limpa) a lista só com as remessas FOB, ordenada pela Data SM
function filtraFob() {
  const ativo = TF.inc === "FOB";
  TF.inc = ativo ? "TODOS" : "FOB"; TF.sit = "TODAS"; TF.sm = "TODOS"; TF.busca = ""; $("#tf-busca").value = ""; $("#tf-sit").value = "TODAS";
  if (!ativo) { TF.ord = "dataSm"; TF.dir = -1; }
  renderTransf();
  if (!ativo) $("#t-tf").scrollIntoView({ behavior: "smooth", block: "start" });
}
$("#tf-kpis").addEventListener("click", (e) => { if (e.target.closest('[data-acao="fob"]')) filtraFob(); });
$("#tf-kpis").addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.closest('[data-acao="fob"]')) { e.preventDefault(); filtraFob(); } });
// exporta a lista filtrada (todas as linhas, não só as 300 da tela): ; UTF-8 com BOM, datas dd/mm/aaaa
$("#tf-csv").onclick = () => {
  if (!S.dash || !S.dash.transferencias) return;
  const dh = (v) => (v ? fmtDataHoraCompleta(v) : ""), d = (v) => (v ? fmtDiaISO(v) : "");
  const col = [
    ["Pedido (Remessa)", (t) => t["Pedido de Venda"]], ["Tipo", (t) => t.Tipo], ["Centro origem", (t) => t.Centro], ["Depósito origem", (t) => t["Depósito"]],
    ["Centro destino (VL06O)", (t) => t.centroVl ?? ""], ["Depósito destino (VL06O)", (t) => t.depVl ?? ""],
    ["Etapa", (t) => t["Status Cockpit"]], ["Status WMS", (t) => t["Status WMS"]], ["Carga", (t) => t.Carga ?? ""], ["Transportadora", (t) => t.Transportadora ?? ""],
    ["Volumes", (t) => t["Qtde Volume"]], ["Cadastro (WMS)", (t) => dh(t["Cadastrada em"])], ["Expedido (WMS)", (t) => dh(t["Expedido em"])],
    ["SM (VL06O)", (t) => t.smTxt ?? ""], ["Data SM", (t) => d(t.dataSm)], ["Saída de mercadorias", (t) => d(t.saida)],
    ["Incoterm", (t) => t.inc ?? ""],
    ["Idade (h)", (t) => (t["Expedido em"] ? "" : nf1.format(t.idade))], ["Sem movimento (h)", (t) => (t["Expedido em"] ? "" : nf1.format(t.parado))],
  ];
  const l = TF.filtrada || [];
  baixaCsv([col.map(([r]) => r), ...l.map((t) => col.map(([, f]) => f(t)))], `transferencias_${T.hoje}.csv`);
  toast(`${fmt(l.length)} transferências exportadas.`);
};

// ============================================================ SAP: INTEGRAÇÃO (ZSD042)
const SAPL = { busca: "", status: "TODOS", inc: "TODOS", ord: "idade", dir: -1, pagina: [], filtrada: [] };
const SAP_COR = (k) => ({ pendente: "var(--critical)", bloqueada: "var(--warning)", fora_periodo: "var(--axis)", no_wms: "var(--good)", sem_base_wms: "var(--axis)" }[k] || "var(--axis)");
function sapChaveStatus(txt) { const st = sapStatus(); return Object.keys(st).find((k) => st[k] === txt) || "pendente"; }
function sapIdadePill(r) {
  if (r.idade == null) return "–";
  const sd = sapD(), at = sd.cfg.idade_pendente_atencao_horas ?? 4, cr = sd.cfg.idade_pendente_critica_horas ?? 24;
  const cls = sapChaveStatus(r["Status SAP"]) !== "pendente" ? "" : r.idade >= cr ? "idade-critica" : r.idade >= at ? "idade-atencao" : "idade-ok";
  return `<span class="pill ${cls}">${cls ? "<i></i>" : ""}${fmtHoras(r.idade)}</span>`;
}
// ---------------------------------------------------------------- tempo de integração SAP → WMS
// Fonte: `zsd042.integracao` do sap.json (por canal do SAP e centro do SAP, com totais "TODOS"). Respeita o filtro de canal.
function renderIntegracao() {
  const cont = $("#t-integ"), nota = $("#integ-nota");
  const z = S.sap && S.sap.zsd042, it = z && z.integracao;
  if (!z) { nota.innerHTML = ""; cont.innerHTML = `<div class="vazio">Importe a ZSD042 (SAP) para medir o tempo de integração no WMS.</div>`; return; }
  if (!z.cobertura.cruzado_com_wms) { nota.innerHTML = ""; cont.innerHTML = `<div class="vazio">Sem base do WMS para cruzar: importe ou publique o Acompanhamento Geral.</div>`; return; }
  if (!it) { nota.innerHTML = ""; cont.innerHTML = `<div class="vazio">Disponível a partir da próxima publicação da ZSD042 ou da base do WMS.</div>`; return; }
  const alvo = it.alvo_horas, canal = S.filtros.canal, ordem = S.dash.regras.ordem_canais;
  const canais = [...new Set(it.grupos.map((g) => g.Canal).filter((c) => c !== "TODOS"))]
    .sort((a, b) => ((ordem.indexOf(a) + 1) || 99) - ((ordem.indexOf(b) + 1) || 99) || a.localeCompare(b))
    .filter((c) => canal === "TODOS" || c === canal);
  const linhasT = [];
  if (canal === "TODOS") { const t = it.grupos.find((g) => g.Canal === "TODOS"); if (t) linhasT.push({ ...t, tipo: "total" }); }
  for (const c of canais) {
    const t = it.grupos.find((g) => g.Canal === c && g.Centro === "TODOS");
    if (t) linhasT.push({ ...t, tipo: "canal" });
    it.grupos.filter((g) => g.Canal === c && g.Centro !== "TODOS").sort((a, b) => b.remessas - a.remessas).forEach((g) => linhasT.push({ ...g, tipo: "centro" }));
  }
  const maxP = Math.max(1, ...linhasT.map((g) => g.p90_h || 0));
  const pctPill = (g) => { const v = g.pct_acima; if (v == null) return "–";
    const cor = v <= 0.1 ? "var(--good)" : v <= 0.25 ? "var(--warning)" : "var(--critical)";
    return `<span class="pill" title="${fmt(g.acima_alvo)} de ${fmt(g.remessas)} remessas acima de ${fmtAlvo(alvo)}"><i style="background:${cor}"></i>${fmtPct(v)}</span>`; };
  const nome = (g) => g.tipo === "total" ? "Todos os canais" : g.tipo === "canal"
    ? `<span class="pill"><i style="background:${CORES_CANAL[g.Canal] || "var(--axis)"}"></i>${esc(NOME_CANAL[g.Canal] || g.Canal)}</span>` : `<span class="sub-linha">centro ${esc(g.Centro)}</span>`;
  cont.innerHTML = linhasT.length ? `<div class="tabela-wrap" style="max-height:380px"><table class="t"><thead><tr><th>Canal / centro (SAP)</th><th class="num">Remessas</th><th class="num">Mediana</th><th class="num">p90</th><th class="num">Acima de ${fmtAlvo(alvo)}</th></tr></thead><tbody>
    ${linhasT.map((g) => `<tr class="${g.tipo === "centro" ? "" : "linha-forte"}"><td>${nome(g)}</td><td class="num">${fmt(g.remessas)}</td><td class="num">${fmtHoras(g.mediana_h)}</td>
      <td class="num"><div class="barra-cel"><span>${fmtHoras(g.p90_h)}</span><i style="width:${((g.p90_h || 0) / maxP) * 70}px;${(g.p90_h || 0) > alvo ? "background:var(--serious)" : ""}"></i></div></td><td class="num">${pctPill(g)}</td></tr>`).join("")}
    </tbody></table></div>` : `<div class="vazio">Nenhuma remessa deste canal está nas duas bases.</div>`;
  const j = it.janela || {};
  nota.innerHTML = [
    `<div>Horas da <b>criação da remessa na ZSD042</b> (data e hora) ao <b>cadastro do pedido no WMS</b> (Cadastrada em), só das ${fmt(it.remessas_nas_duas_bases)} remessas presentes nas duas bases. Alvo: <b>${fmtAlvo(alvo)}</b> (<code>sap.integracao_alvo_horas</code>).</div>`,
    `<div class="aviso">Cobre só a janela da extração da ZSD042${j.inicio ? `: remessas criadas de ${fmtDataHora(j.inicio)} a ${fmtDataHora(j.fim)}` : ""}.</div>`,
    it.inconsistentes ? `<div>${fmt(it.inconsistentes)} remessa${it.inconsistentes === 1 ? "" : "s"} com cadastro no WMS antes da criação no SAP (inconsistente${it.inconsistentes === 1 ? "" : "s"}) ficaram fora da conta.</div>` : "",
  ].join("");
}

function renderSap() {
  renderIntegracao();
  const sd = sapD(), st = sapStatus();
  const limpa = () => { ["#sap-canais", "#t-sap", "#sap-nota", "#t-sap-mapa"].forEach((s) => ($(s).innerHTML = "")); $("#sap-mapa-cartao").hidden = true; $("#sap-sub").textContent = ""; };
  if (!sd || !S.sap.zsd042) {
    limpa();
    $("#sap-kpis").innerHTML = `<div class="cartao largo vazio" style="grid-column:1/-1">${S.sap ? "Só a VL06O foi carregada." : "Ainda não há dados do SAP."} Para ver as remessas pendentes de integração e as bloqueadas, importe a <b>ZSD042</b> (e a <b>VL06O</b>). <b>Exporte no SAP com o script (Scripts SAP) e use Importar base › ZSD042 (SAP) ou VL06O (SAP)</b>.</div>`;
    return;
  }
  const canal = S.filtros.canal;
  const cruza = S.sap.zsd042.cobertura.cruzado_com_wms;
  const c = sapContagem(canal);
  const rem = sd.rem.filter((r) => canal === "TODOS" || r.Canal === canal);
  const pend = rem.filter((r) => r["Status SAP"] === st.pendente);
  const velha = pend.reduce((m, r) => Math.max(m, r.idade || 0), 0);
  const zm = S.sap.meta.zsd042, ini = S.sap.zsd042.cobertura.inicio_wms;
  const motivos = new Set(rem.filter((r) => r["Status SAP"] === st.bloqueada).map((r) => r.Bloqueio || "(sem motivo)")).size;
  $("#sap-kpis").innerHTML = [
    kpi({ rotulo: "Pendentes de integração no WMS", valor: cruza ? fmt(c.pend) : "–", hero: true, det: cruza ? `liberadas no SAP, ainda sem pedido no WMS${pend.length ? ` · a mais antiga há ${fmtHoras(velha)}` : ""}` : "sem base do WMS para cruzar" }),
    kpi({ rotulo: "Bloqueadas no SAP", valor: fmt(c.bloq), det: c.bloq ? `${fmt(motivos)} motivo${motivos === 1 ? "" : "s"} de bloqueio de faturamento` : "nenhuma na lista bloqueada" }),
    kpi({ rotulo: "Integradas no WMS", valor: cruza ? fmt(c.ok) : "–", det: "liberadas no SAP e já no WMS" }),
    kpi({ rotulo: "Fora do período da base WMS", valor: cruza ? fmt(c.fora) : "–", det: ini ? `criadas antes de ${fmtDiaISO(ini)}, início da base WMS (data de referência do canal): não contam como pendentes` : "" }),
  ].join("");
  const canais = [...new Set([...S.dash.regras.ordem_canais, ...sd.resumo.map((r) => r.Canal)])].filter((x) => sd.resumo.some((r) => r.Canal === x));
  $("#sap-canais").innerHTML = canais.map((cn) => {
    const k = sapContagem(cn), pe = sd.rem.filter((r) => r.Canal === cn && r["Status SAP"] === st.pendente);
    const v = pe.reduce((m, r) => Math.max(m, r.idade || 0), 0);
    return `<button class="sap-canal" data-canal="${esc(cn)}" aria-pressed="${canal === cn}" style="border-left-color:${CORES_CANAL[cn] || "var(--axis)"}" title="Filtrar por ${esc(NOME_CANAL[cn] || cn)}">
      <h3>${esc(NOME_CANAL[cn] || cn)}</h3><div class="linhas">
      <span class="pend">Pendentes de integração</span><b>${cruza ? fmt(k.pend) : "–"}</b>
      <span>Bloqueadas no SAP</span><b>${fmt(k.bloq)}</b>
      <span>Integradas no WMS</span><b>${cruza ? fmt(k.ok) : "–"}</b>
      ${pe.length ? `<span>Pendente mais antigo</span><b>${fmtHoras(v)}</b>` : ""}</div></button>`;
  }).join("");
  // lista
  const incs = [...new Set(rem.map((r) => r.inc).filter(Boolean))].sort();
  const sts = [st.pendente, st.bloqueada, st.fora_periodo];
  if (SAPL.status !== "TODOS" && !sts.includes(SAPL.status)) SAPL.status = "TODOS";
  $("#sap-status").innerHTML = `<option value="TODOS">Todas as situações</option>${sts.map((s) => `<option ${s === SAPL.status ? "selected" : ""}>${esc(s)}</option>`).join("")}`;
  $("#sap-inc").innerHTML = `<option value="TODOS">Qualquer incoterm</option>${incs.map((i) => `<option ${i === SAPL.inc ? "selected" : ""}>${esc(i)}</option>`).join("")}`;
  const q = SAPL.busca.trim().toUpperCase();
  let l = rem.filter((r) => (SAPL.status === "TODOS" || r["Status SAP"] === SAPL.status) && (SAPL.inc === "TODOS" || r.inc === SAPL.inc) &&
    (!q || [r.Remessa, r.Transportadora, r.Bloqueio, r["Centro SAP"], r["Depósito SAP"]].some((v) => String(v ?? "").toUpperCase().includes(q))));
  l = [...l].sort((a, b) => (a[SAPL.ord] > b[SAPL.ord] ? 1 : a[SAPL.ord] < b[SAPL.ord] ? -1 : 0) * SAPL.dir);
  SAPL.filtrada = l; SAPL.pagina = l.slice(0, 300);
  $("#sap-sub").textContent = `${fmt(l.length)} remessas${l.length > 300 ? " · mostrando as 300 primeiras (o CSV leva todas)" : ""} · idade desde a criação da remessa até a extração da ZSD042`;
  const notas = [`ZSD042 extraída em <b>${fmtDataHora(zm.data_extracao)}</b>${S.sap.meta.principal ? ` · cruzada com a base do WMS de <b>${fmtDataHora(S.sap.meta.principal.data_extracao)}</b>` : ""}.`];
  if (!cruza) notas.push(`<span class="aviso">Sem base do WMS para cruzar: as pendências não podem ser apontadas. Importe ou publique a base do Acompanhamento Geral.</span>`);
  else if (ini) notas.push(`Remessas criadas antes de ${fmtDiaISO(ini)} (início da base WMS, pela data de referência do canal) aparecem como <b>${esc(st.fora_periodo)}</b>, não como pendentes.`);
  notas.push(`O canal vem do <b>Canal de distribuição</b> da ZSD042 (24 E-commerce, 40 Lojas, 19 Garantia); o centro e o depósito do SAP podem diferir dos do WMS.`);
  $("#sap-nota").innerHTML = notas.map((n) => `<div>${n}</div>`).join("");
  const cols = [["Remessa", "Remessa"], ["Status SAP", "Situação"], ["Canal", "Canal"], ["Centro SAP", "SAP centro / dep."], ["wms", "WMS centro / dep."],
    ["Criada em", "Criada em"], ["idade", "Idade"], ["Transportadora", "Transportadora"], ["inc", "Incoterm"], ["Bloqueio", "Motivo do bloqueio"]];
  const cel = (r, k) => {
    const v = r[k];
    if (k === "Status SAP") return `<td><span class="pill"><i style="background:${SAP_COR(sapChaveStatus(v))}"></i>${esc(v)}</span></td>`;
    if (k === "Canal") return `<td><span class="pill"><i style="background:${CORES_CANAL[v] || "var(--axis)"}"></i>${esc(NOME_CANAL[v] || v)}</span></td>`;
    if (k === "Centro SAP") return `<td>${esc(r["Centro SAP"] ?? "–")} / ${esc(r["Depósito SAP"] ?? "–")}</td>`;
    if (k === "wms") return r["Centro WMS"] ? `<td>${esc(r["Centro WMS"])} / ${esc(r["Depósito WMS"] ?? "–")}</td>` : `<td class="vazio-cel" title="A remessa não está no WMS">–</td>`;
    if (k === "Criada em") return `<td>${v ? fmtDataHoraCompleta(v) : "–"}</td>`;
    if (k === "idade") return `<td class="num">${sapIdadePill(r)}</td>`;
    if (k === "Transportadora" || k === "Bloqueio") return `<td class="corta" title="${esc(v ?? "")}">${esc(v ?? "–")}</td>`;
    if (k === "inc") return `<td>${esc(v ?? "–")}</td>`;
    return `<td>${esc(v ?? "")}</td>`;
  };
  if (CELULAR.matches) {
    $("#t-sap").innerHTML = `<div class="ped-cards">${SAPL.pagina.map((r) => `<div class="ped-card">
      <div class="l1"><b>${esc(r.Remessa)}</b>${sapIdadePill(r)}</div>
      <div class="l2"><span>${esc(r["Status SAP"])}</span><span>${esc(NOME_CANAL[r.Canal] || r.Canal)}</span></div>
      <div class="l3"><span>SAP ${esc(r["Centro SAP"] ?? "–")}/${esc(r["Depósito SAP"] ?? "–")}${r["Centro WMS"] ? ` · WMS ${esc(r["Centro WMS"])}/${esc(r["Depósito WMS"] ?? "–")}` : ""}</span><span>${esc(r.Transportadora ?? "")}</span></div>
      ${r.Bloqueio ? `<div class="l3"><span>${esc(r.Bloqueio)}</span></div>` : ""}</div>`).join("") || `<div class="vazio">Nenhuma remessa encontrada</div>`}</div>`;
  } else {
    $("#t-sap").innerHTML = `<div class="tabela-wrap" style="max-height:560px"><table class="t"><thead><tr>${cols.map(([k, r]) =>
      `<th data-ord="${k}" class="${k === "idade" ? "num" : ""}">${r}${SAPL.ord === k ? (SAPL.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
      <tbody>${SAPL.pagina.map((r) => `<tr>${cols.map(([k]) => cel(r, k)).join("")}</tr>`).join("") || `<tr><td colspan="${cols.length}" class="vazio">Nenhuma remessa encontrada</td></tr>`}</tbody></table></div>`;
  }
  // centro/depósito SAP × WMS
  const mapa = sd.mapa;
  $("#sap-mapa-cartao").hidden = !mapa.length;
  $("#t-sap-mapa").innerHTML = mapa.length ? `<div class="tabela-wrap" style="max-height:300px"><table class="t"><thead><tr><th>SAP centro / depósito</th><th>WMS centro / depósito</th><th class="num">Remessas</th><th></th></tr></thead><tbody>${
    mapa.map((m) => { const dif = m["Centro SAP"] !== m["Centro WMS"] || m["Depósito SAP"] !== m["Depósito WMS"];
      return `<tr><td>${esc(m["Centro SAP"] ?? "–")} / ${esc(m["Depósito SAP"] ?? "–")}</td><td>${esc(m["Centro WMS"] ?? "–")} / ${esc(m["Depósito WMS"] ?? "–")}</td><td class="num">${fmt(m.remessas)}</td><td>${dif ? "diferente" : ""}</td></tr>`; }).join("")}</tbody></table></div>` : "";
}
$("#sap-canais").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-canal]"); if (!b) return;
  S.filtros = { canal: S.filtros.canal === b.dataset.canal ? "TODOS" : b.dataset.canal, centro: "TODOS", deposito: "TODOS" };
  montaFiltros(); render();
});
$("#t-sap").addEventListener("click", (e) => {
  const th = e.target.closest("th[data-ord]"); if (!th) return;
  const k = th.dataset.ord; SAPL.dir = SAPL.ord === k ? -SAPL.dir : (k === "idade" ? -1 : 1); SAPL.ord = k; renderSap();
});
let tSap;
$("#sap-busca").oninput = (e) => { clearTimeout(tSap); tSap = setTimeout(() => { SAPL.busca = e.target.value; renderSap(); }, 180); };
$("#sap-status").onchange = (e) => { SAPL.status = e.target.value; renderSap(); };
$("#sap-inc").onchange = (e) => { SAPL.inc = e.target.value; renderSap(); };
$("#sap-csv").onclick = () => {
  const l = SAPL.filtrada || [];
  const col = [["Remessa", (r) => r.Remessa], ["Situação", (r) => r["Status SAP"]], ["Canal", (r) => NOME_CANAL[r.Canal] || r.Canal], ["Centro SAP", (r) => r["Centro SAP"] ?? ""],
    ["Depósito SAP", (r) => r["Depósito SAP"] ?? ""], ["Centro WMS", (r) => r["Centro WMS"] ?? ""], ["Depósito WMS", (r) => r["Depósito WMS"] ?? ""],
    ["Criada em", (r) => fmtDataHoraCompleta(r["Criada em"])], ["Idade (h)", (r) => (r.idade == null ? "" : nf1.format(r.idade))], ["Transportadora", (r) => r.Transportadora ?? ""],
    ["Incoterm", (r) => r.inc ?? ""], ["Motivo do bloqueio", (r) => r.Bloqueio ?? ""]];
  baixaCsv([col.map(([r]) => r), ...l.map((r) => col.map(([, f]) => f(r)))], `remessas_sap_${T.hoje}.csv`);
  toast(`${fmt(l.length)} remessas exportadas.`);
};

// ============================================================ PEDIDO EM DETALHE
const PASSOS_PED = [
  ["Data de referência", REF], ["Onda gerada", "Onda Gerada em"], ["Separado", "Separado em"],
  ["Conferido", "Conferido em"], ["Faturado", "Faturado em"], ["Expedido", "Expedido em"],
];
const ETAPA_LT = ["Referência → Onda", "Onda → Separado", "Separado → Conferido", "Conferido → Faturado", "Faturado → Expedido"];
function abrePedido(p) {
  if (!p) return;
  const ref = dtBR(S.dash.meta.data_extracao).getTime();
  const h = (a, b) => (b - a) / 3600e3;
  const valor = (c) => (c === REF ? refDe(p) : p[c]);
  const datas = PASSOS_PED.map(([, c]) => (valor(c) ? dtBR(valor(c)).getTime() : null));
  const ultimo = datas.reduce((u, d, i) => (d != null ? i : u), -1);
  const lt = (S.dash.leadtime || []).filter((l) => l.chave === p.Canal);
  const med = (etapa) => lt.find((l) => l.etapa === etapa);
  let anterior = null;
  const itens = PASSOS_PED.map(([nome], i) => {
    const d = datas[i];
    if (d != null) {
      const dur = anterior != null ? `<div class="det">${fmtHoras(h(anterior, d))} depois da etapa anterior</div>` : "";
      anterior = d;
      return `<li class="feito"><span class="pt"></span><span class="nome">${nome}</span><span class="quando">${PASSOS_PED[i][1] === REF ? fmtRef(valor(REF)) : fmtDataHora(valor(PASSOS_PED[i][1]))}</span>${dur}</li>`;
    }
    if (i < ultimo) return `<li class="falta"><span class="pt"></span><span class="nome">${nome}</span><span class="quando">sem registro no WMS</span></li>`;
    if (i === ultimo + 1 && ultimo >= 0 && !String(p["Status Cockpit"]).startsWith("7")) {
      const m = med(ETAPA_LT[ultimo]);
      const parado = h(datas[ultimo], ref);
      let cmp = "";
      if (m && m.mediana != null) {
        const acima = m.p90 != null && parado > m.p90;
        cmp = ` · o normal no ${esc(NOME_CANAL[p.Canal] || p.Canal)} é <b>${fmtHoras(m.mediana)}</b>${acima ? ` <span class="alerta">(acima de 90% dos pedidos: ${fmtHoras(m.p90)})</span>` : parado > m.mediana ? " (acima da mediana)" : ""}`;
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
    ["Transportadora", p.Transportadora], ["Carga", p.Carga], ["Onda", p.Onda],
    ["Saída de mercadorias (VL06O)", p.smTxt ? `${p.smTxt}${p.dataSm ? ` · Data SM ${fmtDiaISO(p.dataSm)}` : ""}${p.saida ? ` · saída ${fmtDiaISO(p.saida)}` : ""}` : null],
    ["Destino (VL06O)", p.destino], ["Incoterm", p.inc ? `${p.inc} (ZSD042)` : null],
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
// Célula de planilha segura: texto que começa com = + - @ (ou TAB/CR) viraria fórmula no Excel; recebe ' na frente.
// Número de verdade (ex.: -3,5) não é tocado.
const NUM_PURO = /^[-+]?\d+([.,]\d+)*$/;
function celulaSegura(v) {
  const s = String(v ?? "");
  return /^[=+\-@\t\r]/.test(s) && !NUM_PURO.test(s) ? `'${s}` : s;
}
function baixaCsv(matriz, nome) {
  const txt = "﻿" + matriz.map((r) => r.map((v) => { const s = celulaSegura(v); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(";")).join("\r\n");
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
    ...outros.map(([k, v]) => [`Centro/depósito fora da regra: ${k}`, -v, true]),
    ...(q.pedidos_duplicados_removidos ? [["Pedidos duplicados", -q.pedidos_duplicados_removidos, true]] : []),
    ["Linhas na base tratada", q.linhas_tratadas, false],
  ];
  $("#q-sub").textContent = `${S.dash.meta.arquivo} · processada em ${fmtDataHora(S.dash.meta.processado_em)} · pipeline v${S.dash.meta.versao_pipeline}`;
  const avisos = [];
  const nm = Object.entries(q.status_nao_mapeados || {});
  if (nm.length) avisos.push(`Status sem regra de conversão: ${nm.map(([k, v]) => `<b>${esc(k)}</b> (${v})`).join(", ")}. Inclua em <code>status_cockpit</code>.`);
  const inc = Object.entries(q.inconsistencias_datas || {});
  if (inc.length) avisos.push(`Datas fora de ordem no WMS (mantidas, só informativo): ${inc.map(([k, v]) => `${k}: ${fmt(v)}`).join("; ")}.`);
  const fb = Object.entries(q.data_referencia_fallback || {});
  if (fb.length) avisos.push(`${fb.map(([k, v]) => `<b>${fmt(v)}</b> pedidos de ${esc(k)}`).join(" e ")} sem <b>Emitido em</b> no WMS: a data de referência caiu para <b>Cadastrada em</b> (com hora).`);
  if (q.sem_data_faturamento) avisos.push(`${fmt(q.sem_data_faturamento)} pedidos faturados/expedidos sem data de faturamento no WMS: ficam fora do % no prazo.`);
  const coletaInc = S.dash.coleta && S.dash.coleta.inconsistentes;
  if (coletaInc) avisos.push(`${fmt(coletaInc)} pedidos com expedição antes do faturamento: ficam fora do prazo de coleta (aba Transportadoras).`);
  const integInc = S.sap && S.sap.qualidade && S.sap.qualidade.integracao && S.sap.qualidade.integracao.inconsistentes;
  if (integInc) avisos.push(`${fmt(integInc)} remessas da ZSD042 com cadastro no WMS antes da criação no SAP (inconsistentes): ficam fora do tempo de integração SAP → WMS.`);
  if (q.comparativo_erro) avisos.push(`Não foi possível comparar com a base anterior (${esc(q.comparativo_erro)}). O restante do painel está correto.`);
  if (S.dash.meta.sla_cortado_pela_janela) avisos.push(`O % faturado no prazo é medido a partir de ${fmtDiaLongo(S.dash.meta.sla_inicio)}: os primeiros ${S.dash.regras.sla_dias_cobertura ?? 7} dias da exportação ficam de fora porque nela faltam pedidos cadastrados antes do início.`);
  if (q.data_extracao_origem !== "nome do arquivo") avisos.push("O nome do arquivo não traz o horário de extração; foi usada a maior data encontrada na base.");
  $("#q-funil").innerHTML = `<div class="funil-q">${linhasF.map(([t, v, menos]) => `<div class="l"><span class="${menos ? "menos" : ""}">${esc(t)}</span><span class="num">${v < 0 ? "−" + fmt(-v) : fmt(v)}</span></div>`).join("")}</div>
    ${avisos.map((a) => `<div class="aviso">${ICONE_AVISO}<span>${a}</span></div>`).join("")}`;
  $("#q-regras").innerHTML = `<div class="regras"><dl>
    ${r.ordem_canais.map((c) => `<dt>${NOME_CANAL[c] || c}</dt><dd>${((r.centros_por_canal || {})[c] || []).map((x) => `<span class="tag">${x}</span>`).join("")}${((r.canais || {})[c] || []).length ? ` <small class="nota">depósito se o centro não estiver na regra: ${r.canais[c].join(", ")}</small>` : ""}</dd>`).join("")}
    <dt>Outros centros/depósitos</dt><dd>removidos</dd>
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
  renderRegrasBases();
  $("#t-hist").innerHTML = h.length ? `<div class="tabela-wrap" style="max-height:420px"><table class="t"><thead><tr><th>Extraída em</th><th>Processada em</th><th>Enviada por</th><th>Arquivo</th><th class="num">Linhas lidas</th><th class="num">Tratadas</th><th class="num">Em operação</th><th class="num">Aguard. coleta</th><th class="num">Expedidos no dia</th></tr></thead><tbody>
    ${[...h].reverse().map((s) => `<tr><td>${fmtDataHora(s.data_extracao)}</td><td>${fmtDataHora(s.processado_em)}</td><td>${esc(s.enviado_por)}</td><td>${esc(s.arquivo)}</td><td class="num">${fmt(s.linhas_lidas)}</td><td class="num">${fmt(s.linhas_tratadas)}</td><td class="num">${fmt(s.kpis.backlog_operacao)}</td><td class="num">${fmt(s.kpis.aguardando_coleta)}</td><td class="num">${fmt(s.kpis.expedidos_hoje)}</td></tr>`).join("")}
  </tbody></table></div>` : `<div class="vazio">Sem histórico publicado.</div>`;
}

// Regras de tratamento e cruzamento das bases: tudo vem de regras (dash.regras / sap.meta.config) e das
// contagens de qualidade publicadas; nada de número fixo aqui. Só agregados e remessas já publicadas.
function renderRegrasBases() {
  const d = S.dash, q = d.qualidade, r = d.regras, sap = S.sap, cub = S.cub;
  const tags = (l) => (l || []).map((x) => `<span class="tag">${esc(x)}</span>`).join("") || "–";
  const nc = (c) => esc(NOME_CANAL[c] || c);
  const tabela = (cab, linhas, num = []) => `<div class="tabela-wrap"><table class="t"><thead><tr>${cab.map((c, i) => `<th${num.includes(i) ? ' class="num"' : ""}>${esc(c)}</th>`).join("")}</tr></thead><tbody>${linhas.map((l) => `<tr>${l.map((v, i) => `<td${num.includes(i) ? ' class="num"' : ""}>${v}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${cab.length}" class="zero">nenhum</td></tr>`}</tbody></table></div>`;
  const pares = (o) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]);
  const bloco = (titulo, resumo, corpo, aberto) => `<details class="regra-bloco"${aberto ? " open" : ""}><summary><b>${titulo}</b><span>${resumo}</span></summary><div class="regra-corpo">${corpo}</div></details>`;
  const ordem = r.ordem_canais || Object.keys(r.canais || {});
  const centros = r.centros_por_canal || {};
  const dep = r.canais || {};
  const origem = q.canal_origem || {};
  const outros = pares(q.removido_outros_depositos);
  const div = pares(q.canal_por_deposito_divergente), semDep = pares(q.canal_deposito_sem_canal_proprio);
  const comp = r.dias_sla;

  // ---- WMS
  const pzs = r.prazos_faturamento_horas || {}, ref = r.data_referencia_por_canal || {};
  const stLinhas = Object.entries(r.status_cockpit || {}).map(([c, l]) => [esc(c), tags(l)]);
  const wms = `
    <h3>Centro, depósito e tipo</h3>
    <p>Da coluna <b>Classificação Tipo Pedido</b> saem três campos: <code>B124_B137 - REJEIT. PROD.CAC</code> → centro <b>B124</b>, depósito <b>B137</b>, tipo <b>REJEIT. PROD.CAC</b>. Sem esse padrão o pedido fica <i>sem classificação</i>.</p>
    <h3>Canal: primeiro o centro</h3>
    <ol class="regra-passos">
      ${Object.keys(r.depositos_canal_fixo || {}).length ? `<li><b>Exceção por depósito</b>, vale antes do centro: ${Object.entries(r.depositos_canal_fixo).map(([d, c]) => `<span class="tag">${esc(d)} → ${nc(c)}</span>`).join(" ")} (${fmt(origem.deposito_fixo)} pedidos nesta base). Ex.: B416 (Blue Service) fica em centros de Lojas mas atende Garantia.</li>` : ""}
      <li><b>Centro</b> da tabela abaixo define o canal (${fmt(origem.centro)} pedidos nesta base).</li>
      <li>Só se o centro não estiver na tabela, vale o <b>depósito</b> (${fmt(origem.deposito)} pedidos nesta base).</li>
      <li>Nem centro nem depósito na regra: o pedido sai do escopo do Cockpit (contado por centro_depósito).</li>
    </ol>
    ${tabela(["Canal", "Centros (regra principal)", "Depósitos (só se o centro não estiver na regra)"], ordem.map((c) => [nc(c), tags(centros[c]), tags(dep[c])]))}
    <p class="nota">Um depósito pode atender mais de um canal (ex. B137, rejeitados/avaria, aparece em E-commerce, Lojas e Garantia): por isso o depósito não decide o canal quando o centro é conhecido. O depósito continua disponível como filtro.</p>
    ${div.length ? `<p>Pedidos em que o depósito sozinho indicaria outro canal (vale o do centro): ${div.map(([k, v]) => `<span class="tag">${esc(k)} · ${fmt(v)}</span>`).join("")}</p>` : `<p>Nenhum pedido em que o depósito indicaria outro canal.</p>`}
    ${semDep.length ? `<p>Depósito sem canal próprio, canal pelo centro: ${semDep.map(([k, v]) => `<span class="tag">${esc(k)} · ${fmt(v)}</span>`).join("")}</p>` : ""}
    <h3>Exclusões desta base</h3>
    ${tabela(["Regra", "Pedidos"], [
      [`Transportadora ${tags(r.transportadoras_excluidas)} → vão para a aba Transferências`, fmt(q.removido_transportadora_excluida)],
      ["Sem classificação (sem centro/depósito)", fmt(q.removido_sem_classificacao)],
      [`Centro/depósito fora da regra${outros.length ? ": " + outros.map(([k, v]) => `${esc(k)} (${fmt(v)})`).join(", ") : ""}`, fmt(outros.reduce((a, [, v]) => a + v, 0))],
      ["Pedido de Venda duplicado (fica a última ocorrência; pedido vazio nunca é duplicado)", fmt(q.pedidos_duplicados_removidos)],
    ], [1])}
    <h3>Status WMS → Cockpit</h3>
    ${tabela(["Etapa do Cockpit", "Status do WMS"], stLinhas)}
    ${pares(q.status_nao_mapeados).length ? `<p>Status sem regra (viram "0. Status não mapeado"): ${pares(q.status_nao_mapeados).map(([k, v]) => `<span class="tag">${esc(k)} · ${fmt(v)}</span>`).join("")}</p>` : ""}
    <h3>Data de referência e prazos por canal</h3>
    ${tabela(["Canal", "Data de referência", "Prazo até faturar", "Em risco a partir de", "Sem data (caiu para padrão)"], ordem.map((c) => [nc(c), esc(ref[c] || r.data_referencia_padrao), pzs[c] != null ? `${fmt(pzs[c])} h` : "–", pzs[c] != null ? `${fmt(pzs[c] * (r.prazo_risco_pct ?? 0.75))} h (${fmtPct(r.prazo_risco_pct)})` : "–", fmt((q.data_referencia_fallback || {})[c] || 0)]), [2, 3, 4])}
    <p class="nota">Emitido em não tem hora: conta a partir de 00:00 do dia. Vazio cai para <b>${esc(r.data_referencia_padrao)}</b>. % faturado no prazo em ${fmt(comp)} dias.</p>
    <h3>Anonimização (repositório público)</h3>
    <p>Só estas colunas são guardadas e publicadas: ${tags(r.colunas_publicadas_base)}. Qualquer outra coluna é descartada. O <b>Destinatário</b> vira <b>${esc(r.marcador_cliente || "(CLIENTE)")}</b> (exceto destinatário interno de transferência) e sai da base tratada publicada.</p>`;

  // ---- ZSD042
  let zsd = `<p class="nota">Sem ZSD042 publicada.</p>`, zRes = "sem base";
  if (sap && sap.zsd042) {
    const cfg = sap.meta.config || {}, stx = cfg.status || {};
    const porSt = {};
    (sap.zsd042.resumo ? objs(sap.zsd042.resumo) : []).forEach((x) => { porSt[x["Status SAP"]] = (porSt[x["Status SAP"]] || 0) + (x.remessas || 0); });
    const dv = sap.qualidade && sap.qualidade.divergencia_canal;
    const ex = dv && dv.exemplos ? objs(dv.exemplos) : [];
    const ord = ["pendente", "bloqueada", "fora_periodo", "no_wms", "sem_base_wms"];
    const desc = { pendente: "Liberada no SAP e ainda não está no WMS", bloqueada: "Lista de bloqueadas (motivo em Bloq.Fat.Fornecimento)", fora_periodo: "Criada antes do início da base WMS do canal (data de referência)", no_wms: "Remessa encontrada no WMS (inclusive transferências e pedidos fora do escopo)", sem_base_wms: "Sem base do WMS carregada para cruzar" };
    zRes = `${fmt(sap.meta.zsd042 && sap.meta.zsd042.remessas)} remessas${dv ? ` · ${fmt(dv.total)} com canal divergente` : ""}`;
    zsd = `
      <h3>Chave</h3>
      <p><b>Remessa</b> do SAP = <b>Pedido de Venda</b> do WMS, normalizados como texto, sem espaços e sem zeros à esquerda. Várias linhas (itens) da mesma remessa viram uma.</p>
      <h3>Canal no SAP</h3>
      <p>Vem do <b>Canal distribuição</b>: ${Object.entries(cfg.canais_distribuicao || {}).map(([k, v]) => `<span class="tag">${esc(k)} → ${nc(v)}</span>`).join("")}. Nas visões do SAP vale este canal; nas visões do WMS vale a regra do centro.</p>
      ${(cfg.canais_pelo_centro || []).length ? `<p>Canal distribuição que <b>não define canal</b>: ${cfg.canais_pelo_centro.map((k) => `<span class="tag">${esc(k)}</span>`).join("")} (devoluções/rejeitados do depósito B137, em qualquer centro): o canal vem do <b>centro</b>, como no WMS${Object.keys((sap.qualidade && sap.qualidade.zsd042 && sap.qualidade.zsd042.canal_pelo_centro) || {}).length ? ` (${pares(sap.qualidade.zsd042.canal_pelo_centro).map(([k, v]) => `${esc(k)}: ${fmt(v)} remessas`).join(", ")} nesta base)` : ""}.</p>` : ""}
      ${Object.keys(cfg.centros_sap_wms || {}).length ? `<p>Centros com código diferente no SAP e no WMS (mesmo centro): ${Object.entries(cfg.centros_sap_wms).map(([a, b]) => `<span class="tag">SAP ${esc(a)} = WMS ${esc(b)}</span>`).join("")}.</p>` : ""}
      <h3>Situação da remessa</h3>
      ${tabela(["Situação", "Regra", "Remessas"], ord.filter((k) => stx[k]).map((k) => [esc(stx[k]), desc[k], fmt(porSt[stx[k]] || 0)]), [2])}
      <p class="nota">Idade da pendência (desde a criação no SAP): atenção a partir de ${fmt(cfg.idade_pendente_atencao_horas)} h, crítica a partir de ${fmt(cfg.idade_pendente_critica_horas)} h. Tempo de integração SAP → WMS: alvo de ${fmt(cfg.integracao_alvo_horas)} h.</p>
      <h3>Divergência de canal WMS × SAP</h3>
      ${dv ? `<p>${fmt(dv.remessas_comparadas)} remessas nas duas bases; <b>${fmt(dv.total)}</b> com canal diferente${pares(dv.por_par).length ? ": " + pares(dv.por_par).map(([k, v]) => `<span class="tag">${esc(k.replace(/[A-Z-]+/g, (c) => NOME_CANAL[c] || c))} · ${fmt(v)}</span>`).join("") : "."}</p>
        ${ex.length ? `<div class="regra-ex">${tabela(["Remessa", "Centro WMS", "Depósito WMS", "Canal WMS", "Canal SAP"], ex.map((x) => [esc(x.Remessa), esc(x["Centro WMS"]), esc(x["Depósito WMS"]), nc(x["Canal WMS"]), nc(x["Canal SAP"])]))}</div>${dv.total > ex.length ? `<p class="nota">Mostrando ${fmt(ex.length)} de ${fmt(dv.total)}.</p>` : ""}` : ""}` : `<p class="nota">Sem cruzamento com o WMS.</p>`}`;
  }

  // ---- VL06O
  let vl = `<p class="nota">Sem VL06O publicada.</p>`, vRes = "sem base";
  if (sap && sap.meta && sap.meta.vl06o) {
    const cfg = sap.meta.config || {}, sm = cfg.status_sm || {}, tr = sap.transferencias_resumo, c = (sap.qualidade || {}).vl06o_wms || {};
    vRes = c.cruzado ? `${fmt(c.cruzadas)} de ${fmt(c.remessas_vl06o)} remessas cruzadas` : "sem cruzamento";
    vl = `
      <h3>Chave e status</h3>
      <p>Mesma chave da ZSD042 (Remessa = Pedido de Venda). <b>St.mov.mercadorias</b>: ${Object.entries(sm).filter(([k]) => k !== "sem").map(([k, v]) => `<span class="tag">${esc(k)} → ${esc(v)}</span>`).join("")}; remessa com algum item em A fica A. <b>Data SM</b> é a saída realizada quando C e a planejada quando A. <b>Saída Mercads.</b> = Data SM só quando o status é C.</p>
      <h3>Transferências</h3>
      <p>Transferências = pedidos do WMS com transportadora ${tags(r.transportadoras_excluidas)}. O <b>FOB</b> vem do Incoterms da ZSD042 (${esc(cfg.incoterm_fob || "FOB")}), pela remessa.</p>
      ${tr ? tabela(["Transferências", "SM concluída", "SM aberta", "Sem VL06O", "FOB"], [[fmt(tr.total), fmt(tr.concluidas), fmt(tr.abertas), fmt(tr.sem_vl06o), fmt(tr.fob)]], [0, 1, 2, 3, 4]) : ""}
      <h3>VL06O × WMS (todas as remessas)</h3>
      ${c.cruzado ? `${tabela(["Remessas VL06O", "No WMS", "Sem WMS", "Centro igual", "Centro diferente"], [[fmt(c.remessas_vl06o), fmt(c.cruzadas), fmt(c.sem_wms), fmt(c.centro_igual), fmt(c.centro_diferente)]], [0, 1, 2, 3, 4])}
        ${c.centro_equivalente ? `<p class="nota">Centro igual inclui ${fmt(c.centro_equivalente)} remessas de centros equivalentes (${Object.entries((sap.meta.config || {}).centros_sap_wms || {}).map(([a, b]) => `SAP ${esc(a)} = WMS ${esc(b)}`).join(", ")}).</p>` : ""}
        ${pares(c.pares_centro_diferente).length ? `<p class="nota">Centro WMS → centro VL06O sem equivalência cadastrada: ${pares(c.pares_centro_diferente).map(([k, v]) => `<span class="tag">${esc(k)} · ${fmt(v)}</span>`).join("")}</p>` : ""}` : `<p class="nota">Sem cruzamento (${esc(c.motivo || "sem dados")}).</p>`}`;
  }

  // ---- Cubagem
  let cb = `<p class="nota">Sem cubagem publicada.</p>`, cRes = "sem base";
  if (cub) {
    const co = cub.cobertura;
    cRes = co ? `${fmt(co.com_cubagem)} de ${fmt(co.pedidos_abertos)} pedidos com cubagem` : "sem cruzamento";
    cb = `<p>Cada pedido em aberto (etapas do acompanhamento, sem ${tags(r.transportadoras_excluidas)}) procura a cubagem primeiro pelo <b>Pedido de Venda</b> e, se não achar, pela <b>Nota Fiscal</b>. Cada linha da cubagem serve a um pedido só.</p>
      ${co ? tabela(["Pedidos em aberto", "Com cubagem", "Pela nota fiscal", "Sem cubagem", "Linhas de cubagem sem pedido", "Transportadora divergente"], [[fmt(co.pedidos_abertos), `${fmt(co.com_cubagem)} (${fmtPct(co.pct)})`, fmt(co.via_nota_fiscal), fmt(co.sem_cubagem), fmt(co.cubagem_sem_pedido && co.cubagem_sem_pedido.linhas), fmt(co.transportadora_divergente)]], [0, 1, 2, 3, 4, 5]) : `<p class="nota">Sem cruzamento com a base principal.</p>`}`;
  }

  $("#q-trat-sub").textContent = `Regras ${d.meta.versao_regras || "–"} · base processada em ${fmtDataHora(d.meta.processado_em)}${sap && sap.meta ? ` · SAP cruzado em ${fmtDataHora(sap.meta.processado_em)}` : ""} · as contagens são da base atual`;
  $("#q-trat").innerHTML = `<div class="regras-bases">
    ${bloco("Base WMS (Acompanhamento Geral)", `${fmt(q.linhas_lidas)} linhas → ${fmt(q.linhas_tratadas)} pedidos · canal pelo centro`, wms, true)}
    ${bloco("Cruzamento ZSD042 ↔ WMS", zRes, zsd)}
    ${bloco("Cruzamento VL06O ↔ WMS", vRes, vl)}
    ${bloco("Cubagem ↔ WMS", cRes, cb)}
  </div>`;
}

// ============================================================ render geral
function atualizaFaixaLocal() {
  const locais = [];
  if (S.origem === "local") locais.push(`${S.local.nome} (extraída em ${fmtDataHora(S.dash.meta.data_extracao)})`);
  if (S.cubLocal && S.cub) locais.push(`a cubagem ${S.cubLocal.arquivo.name} (extraída em ${fmtDataHora(S.cub.meta.data_extracao)})`);
  S.sapLocal.forEach((x) => locais.push(`a ${x.tipo === "sap_zsd042" ? "ZSD042" : "VL06O"} ${x.arquivo.name}`));
  locais.push(...CockpitNavegantes.locais());
  $("#faixa-local").hidden = !locais.length;
  if (locais.length) $("#faixa-local-texto").textContent = ` Você está vendo ${locais.join(" e ")}. Ainda não ${locais.length > 1 ? "estão publicadas" : "está publicada"} para o time.`;
}
function render() {
  const nv = S.aba === "navegantes";
  if (nv) CockpitNavegantes.render();
  $("#rodape").hidden = nv;
  atualizaFaixaLocal();
  if (!S.dash) return;
  atualizaFrescor();
  $("#f-canal").hidden = S.aba === "transf"; // transferências não têm canal
  $("#f-centro").closest("label").hidden = $("#f-deposito").closest("label").hidden = S.aba === "sap"; // centro/depósito do SAP não são os do WMS
  if (!nv) ({ visao: renderVisao, acomp: renderAcomp, wms: renderWms, transp: renderTransp, pedidos: renderPedidos, transf: renderTransf, sap: renderSap, qualidade: renderQualidade })[S.aba]();
  atualizaSeloCub();
  atualizaSeloSap();
  avisosPipeline();
  $("#rodape").innerHTML = `Base: ${esc(S.dash.meta.arquivo)} · período (data de referência) ${fmtDataHora(S.dash.meta.periodo_base.inicio)} a ${fmtDataHora(S.dash.meta.periodo_base.fim)} · ${fmt(S.dash.qualidade.linhas_tratadas)} pedidos tratados · regras ${S.dash.meta.versao_regras} · pipeline v${S.dash.meta.versao_pipeline}`;
}
// Avisos do pipeline gravados em meta do painel publicado: arquivos rejeitados
function avisosPipeline() {
  const m = (S.origem === "publicado" && S.dash && S.dash.meta) || {};
  const partes = [];
  const rej = m.rejeitados || [];
  if (rej.length) partes.push(`${fmt(rej.length)} arquivo${rej.length > 1 ? "s" : ""} rejeitado${rej.length > 1 ? "s" : ""}: ${rej[rej.length - 1].motivo || "motivo não informado"}`);
  const f = $("#faixa-pipeline");
  f.hidden = !partes.length;
  $("#faixa-pipeline-texto").textContent = partes.join(" · ");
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
  // textContent: nome de arquivo, exceção do Python e mensagens NUNCA viram HTML
  t.replaceChildren();
  const sp = document.createElement("span");
  sp.textContent = String(msg ?? "");
  t.append(sp);
  if (acao) {
    const b = document.createElement("button");
    b.textContent = String(acao.rot ?? "");
    b.onclick = () => { t.hidden = true; acao.fn(); };
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(tToast); tToast = setTimeout(() => (t.hidden = true), acao ? 20000 : 4500);
}

// ============================================================ download base tratada
$("#btn-baixar").onclick = async () => {
  if (!S.dash) return;
  const nome = `base_tratada_${T.hoje}_${pad(T.horaRef)}h.csv`;
  if (S.origem === "local") return baixa(new Blob([S.local.csv], { type: "text/csv;charset=utf-8" }), nome);
  const r = await fetch(`data/base_tratada.csv.gz?t=${Date.now()}`, { cache: "no-store" });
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
const NOME_BASE = { base: "Acompanhamento Geral (WMS)", cubagem: "Cubagem (WMS)", sap_zsd042: "ZSD042 (SAP)", sap_vl06o: "VL06O (SAP)" };
// esperado = base escolhida no menu (o arquivo é conferido pelas colunas); null = arrastado: detecta e pede confirmação
function importar(arquivo, esperado = null) {
  if (!arquivo || MODO_CONSULTA()) return;
  progresso(0, "Na primeira importação o navegador baixa o Python (~15 s). As próximas são bem mais rápidas.");
  worker ??= new Worker("assets/worker.js");
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.tipo === "passo") progresso(m.i);
    if (m.tipo === "invalido") { $("#progresso").hidden = true; toast(m.msg); return; }
    if (m.tipo === "detectado") {
      $("#progresso").hidden = true;
      const nome = NOME_BASE[m.det];
      const q = m.det === "base"
        ? `Não reconheci este arquivo como cubagem, ZSD042 ou VL06O. Importar "${arquivo.name}" como ${nome}?`
        : `Este arquivo parece ser ${nome}. Importar "${arquivo.name}" como ${nome}?`;
      if (confirm(q)) importar(arquivo, m.det); else toast("Importação cancelada.");
      return;
    }
    if (m.tipo === "erro") { $("#progresso").hidden = true; toast(`${m.base}: falha ao ${m.passo}. ${m.msg}`); console.error(m.base, m.passo, m.msg); }
    if (m.tipo === "ok") {
      $("#progresso").hidden = true;
      if (m.kind === "sap") {
        S.sap = JSON.parse(m.sap);
        const zsd = m.tipo_sap === "sap_zsd042";
        const nomeEnvio = /\d{13}/.test(arquivo.name) ? m.nomeAnon : `SAP_${zsd ? "ZSD042" : "VL06O"}_${Date.now()}.csv`;
        S.sapLocal = [...S.sapLocal.filter((x) => x.tipo !== m.tipo_sap), { tipo: m.tipo_sap, arquivo, anon: m.anon, nomeAnon: m.nomeAnon, nomeEnvio }];
        if (!S.dash) { toast(`${zsd ? "ZSD042" : "VL06O"} lida. Importe a base do WMS para cruzar.`); return; }
        $(`.abas button[data-aba="${zsd ? "sap" : "transf"}"]`).click();
        render();
        toast(`${zsd ? "ZSD042" : "VL06O"} ${arquivo.name} processada em ${nf1.format(m.segundos)} s.`);
        return;
      }
      if (m.kind === "cubagem") {
        S.cub = JSON.parse(m.cub);
        S.cubLocal = { arquivo, anon: m.anon, nomeAnon: m.nomeAnon };
        if (!S.dash) return toast("Cubagem lida. Importe a base do WMS para cruzar.");
        S.sub = "cubagem"; CUB.modo = "cruzado";
        $('.abas button[data-aba="transp"]').click();   // mostra a cubagem na hora (a aba renderiza)
        render();
        toast(`Cubagem ${arquivo.name} processada em ${nf1.format(m.segundos)} s.`);
        return;
      }
      S.origem = "local"; S.local = { arquivo, csv: m.csv, nome: arquivo.name, anon: m.anon, nomeAnon: m.nomeAnon };
      if (m.cub) S.cub = JSON.parse(m.cub);              // a cubagem que já estava na tela foi cruzada com esta base
      if (m.sap) S.sap = JSON.parse(m.sap);              // idem a ZSD042/VL06O: pendências e transferências refeitas com esta base
      prepara(JSON.parse(m.dash));
      render();
      toast(`Base ${arquivo.name} processada em ${nf1.format(m.segundos)} s.`);
    }
  };
  // a base principal na tela segue junto: a cubagem importada é cruzada com ela; e vice-versa
  const dash = S.dash ? JSON.stringify({ meta: S.dash.meta, pedidos_abertos: S.dash.pedidos_abertos, transferencias: S.dash.transferencias }) : null;
  const cub = S.cub ? JSON.stringify(S.cub) : null;
  const sap = S.sap ? JSON.stringify(S.sap) : null;
  const tratada = S.origem === "local" && S.local ? S.local.csv : null;   // base tratada na tela (senão o worker usa a publicada)
  arquivo.arrayBuffer().then((buf) => worker.postMessage({ nome: arquivo.name, buf, dash, cub, sap, tratada, esperado, acao: esperado ? null : "detectar" }, [buf]));
}
// menu "Importar base": uma opção por base, cada uma com o seu seletor de arquivo
let tipoEscolhido = null;
function fechaMenuImp() { $("#imp-menu").hidden = true; $("#btn-importar").setAttribute("aria-expanded", "false"); }
function ultimaCarga(tipo) {
  const loc = (b) => (b ? " (local, ainda não publicada)" : "");
  if (tipo === "base") return S.dash ? `Última: extraída ${fmtDataHora(S.dash.meta.data_extracao)}${loc(S.origem === "local")}` : "Ainda não carregada";
  if (tipo === "cubagem") return S.cub ? `Última: extraída ${fmtDataHora(S.cub.meta.data_extracao)}${loc(S.cubLocal)}` : "Ainda não carregada";
  const q = S.sap && S.sap.meta[tipo === "sap_zsd042" ? "zsd042" : "vl06o"];
  return q ? `Última: extraída ${fmtDataHora(q.data_extracao)}${loc(S.sapLocal.some((x) => x.tipo === tipo))}` : "Ainda não carregada";
}
$("#btn-importar").onclick = (e) => {
  e.stopPropagation();
  const abrir = $("#imp-menu").hidden;
  if (abrir) $$(".imp-ult").forEach((el) => (el.textContent = ultimaCarga(el.dataset.ult)));
  $("#imp-menu").hidden = !abrir;
  $("#btn-importar").setAttribute("aria-expanded", String(abrir));
};
$$(".imp-item").forEach((b) => (b.onclick = () => {
  tipoEscolhido = b.dataset.tipo;
  $("#arquivo").accept = b.dataset.accept;
  fechaMenuImp();
  $("#arquivo").click();
}));
document.addEventListener("click", (e) => { if (!e.target.closest("#imp")) fechaMenuImp(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#imp-menu").hidden) { fechaMenuImp(); $("#btn-importar").focus(); } });
$("#arquivo").onchange = (e) => { const t = tipoEscolhido; tipoEscolhido = null; if (t) importar(e.target.files[0], t); e.target.value = ""; };
let arrasto = 0;
addEventListener("dragenter", (e) => { if (!MODO_CONSULTA() && [...e.dataTransfer.types].includes("Files")) { arrasto++; $("#soltar").hidden = false; } });
addEventListener("dragleave", () => { if (--arrasto <= 0) { arrasto = 0; $("#soltar").hidden = true; } });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); arrasto = 0; $("#soltar").hidden = true; if (S.aba === "navegantes") CockpitNavegantes.importar([...e.dataTransfer.files]); else importar(e.dataTransfer.files[0]); });
$("#btn-voltar").onclick = () => { CockpitNavegantes.descarta(); carregaPublicado(); };

// ============================================================ PUBLICAÇÃO (GitHub Contents API)
// repositório que serve ESTE site (https://dono.github.io/repo/ -> dono/repo); vazio fora do GitHub Pages
function repoDaOrigem() {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  if (m) { const seg = location.pathname.split("/").filter(Boolean)[0]; return `${m[1]}/${seg || `${m[1]}.github.io`}`; }
  return "";
}
function repoPadrao() {
  try { const s = localStorage.getItem("cockpit-repo"); if (s) return s; } catch {}
  return repoDaOrigem();
}
function envios() {
  const l = [];
  if (S.origem === "local") l.push({ bytes: S.local.anon, nome: S.local.nomeAnon, msg: `Nova base WMS: ${S.local.arquivo.name} (extraída ${fmtDataHora(S.dash.meta.data_extracao)})`, rot: `base do Acompanhamento Geral ${S.local.arquivo.name}` });
  if (S.cubLocal && S.cub) l.push({ bytes: S.cubLocal.anon, nome: S.cubLocal.nomeAnon, msg: `Nova base de cubagem: ${S.cubLocal.arquivo.name} (extraída ${fmtDataHora(S.cub.meta.data_extracao)})`, rot: `cubagem ${S.cubLocal.arquivo.name}` });
  for (const x of S.sapLocal) {
    const rot = `${x.tipo === "sap_zsd042" ? "ZSD042" : "VL06O"} ${x.arquivo.name}`;
    const q = S.sap.meta[x.tipo === "sap_zsd042" ? "zsd042" : "vl06o"];
    l.push({ bytes: x.anon, nome: x.nomeEnvio, msg: `Nova base SAP: ${rot} (extraída ${fmtDataHora(q && q.data_extracao)})`, rot });
  }
  return l;
}
// ---- Token e repositório do notebook. Tudo o que lê/grava/apaga o token passa por estas três funções:
//      para trocar a forma de obter o token (outro armazenamento, cofre, SSO...) basta mexer aqui.
function obterToken() {
  let token = "";
  try { token = localStorage.getItem("cockpit-token") || ""; } catch {}
  return { repo: repoPadrao(), token };
}
function guardarToken(repo, token) {
  try { localStorage.setItem("cockpit-repo", repo); localStorage.setItem("cockpit-token", token); } catch {}
}
function removerToken() {
  try { localStorage.removeItem("cockpit-token"); localStorage.removeItem("cockpit-repo"); localStorage.removeItem("cockpit-sap-pedido"); localStorage.removeItem("cockpit-sap-intervalos"); } catch {}
}
const ghH = (token) => ({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" });
const MSG_SEM_CONFIG = "Abra o link da equipe uma vez neste notebook (peça no grupo do time).";

// Link da equipe (#equipe=...): grava repo + token deste notebook e tira o fragmento da barra de endereço.
// Fragmento nunca vai a servidor algum; o token nunca é escrito em log nem em mensagem de erro.
async function validaTokenRepo(repo, token) {
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}`, { headers: ghH(token), cache: "no-store" });
    if (!r.ok) return false;
    const j = await r.json().catch(() => ({}));
    return !(j && j.permissions && j.permissions.push === false);   // precisa de escrita para publicar
  } catch { return false; }
}
async function aplicaLinkEquipe() {
  const { payload, resto } = CockpitEquipe.extrairDoHash(location.hash);
  if (payload == null) return;
  history.replaceState(null, "", location.pathname + location.search + resto);   // some da barra de endereço na hora
  // o link só vale para o repositório que serve este site: um link de outro repositório é ignorado (o token
  // nunca é gravado nem testado contra um repositório que não seja o deste painel)
  const cfg = CockpitEquipe.decodificar(payload, repoDaOrigem());
  if (!cfg.ok) return toast(cfg.erro || "Link da equipe inválido.");
  if (!(await validaTokenRepo(cfg.repo, cfg.token))) return toast("Link da equipe inválido ou expirado.");
  guardarToken(cfg.repo, cfg.token);
  atualizaPubConfig();
  toast("Publicação configurada neste computador.");
}

function atualizaPubConfig() {
  const { repo, token } = obterToken();
  $("#pub-config").hidden = !token;
  $("#pub-sem-config").hidden = !!token;
  $("#pub-repo-txt").textContent = repo;
  $("#pub-link-wrap").hidden = true; $("#pub-link").value = "";
}
$("#btn-publicar").onclick = () => {
  $("#pub-repo").value = repoPadrao();
  $("#pub-token").value = ""; $("#pub-lembrar").checked = true;
  $("#pub-manual").open = false;
  $("#pub-erro").hidden = true;
  atualizaPubConfig();
  $("#pub-resumo").textContent = `Será enviado: ${[...envios(), ...CockpitNavegantes.envios()].map((x) => x.rot).join(" e ")}.`;
  $("#dlg-publicar").showModal();
};
$("#pub-gerar-link").onclick = async () => {
  const { repo, token } = obterToken();
  if (!token) return;
  const link = CockpitEquipe.montarLink(location.href, { repo, token });
  $("#pub-link").value = link; $("#pub-link-wrap").hidden = false;
  try { await navigator.clipboard.writeText(link); $("#pub-link-msg").textContent = "Link copiado."; }
  catch { $("#pub-link").select(); $("#pub-link-msg").textContent = "Copie o link acima (Ctrl+C)."; }
};
$("#pub-remover").onclick = () => {
  if (!confirm("Remover a configuração deste notebook? Para publicar de novo será preciso abrir o link da equipe.")) return;
  removerToken(); atualizaPubConfig(); toast("Configuração removida.");
};
// envia uma base crua (já sem dados pessoais) para cockpit-logistico/data/entrada/ do branch `dados` (onde vivem os
// dados gerados; main fica só com código). Depois de todas as bases, marcaFila grava um marcador em main, que dispara
// a Action (só main pode publicar no ambiente github-pages); ela traz a entrada de `dados`, processa e publica.
const BRANCH_DADOS = "dados", BRANCH_CODIGO = "main";
// grava um arquivo pela API de conteúdo: busca o sha atual no branch e faz o PUT. Dois envios ao mesmo tempo
// disputam o sha (409/422): busca de novo e tenta outra vez, até 3 vezes. Devolve a última resposta do PUT.
async function gravaNoGitHub(repo, token, { caminho, branch, content, message }) {
  const api = `https://api.github.com/repos/${repo}/contents/${caminho}`;
  const h = ghH(token);
  let r;
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    let sha;
    const ex = await fetch(`${api}?ref=${branch}`, { headers: h, cache: "no-store" });
    if (ex.ok) sha = (await ex.json()).sha;
    r = await fetch(api, { method: "PUT", headers: h, body: JSON.stringify({ message, content, sha, branch }) });
    if (r.ok || ![409, 422].includes(r.status)) break;
  }
  return r;
}
async function enviaAoGitHub(repo, token, { bytes, nome, msg, pasta = "cockpit-logistico/data/entrada/" }) {
  const gz = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  const r = await gravaNoGitHub(repo, token, { caminho: `${pasta}${nomeSeguro(nome)}.gz`,
    branch: BRANCH_DADOS, content: b64DeBuffer(gz), message: msg });
  if (!r.ok) {
    // 404 com token válido (lê o repositório e tem escrita) = o branch `dados` ainda não foi criado
    if (r.status === 404 && await validaTokenRepo(repo, token)) throw new Error("O branch de dados ainda não existe no repositório. Avise quem administra o Cockpit.");
    const erro = r.status === 401 ? "Token inválido ou expirado." : r.status === 403 || r.status === 404 ? "O token não tem acesso de escrita a este repositório." : `GitHub respondeu ${r.status}.`;
    throw new Error(erro);
  }
}
// marcador minúsculo em main (cockpit-logistico/data/fila/ultimo_envio.json): o push dispara a Action.
async function marcaFila(repo, token, nomes, caminho = "cockpit-logistico/data/fila/ultimo_envio.json") {
  const corpo = JSON.stringify({ enviado_em: new Date().toISOString(), arquivos: nomes }, null, 1) + "\n";
  const r = await gravaNoGitHub(repo, token, { caminho, branch: BRANCH_CODIGO,
    content: b64DeBuffer(new TextEncoder().encode(corpo).buffer), message: `Envio de base: ${nomes.join(", ")}` });
  if (!r.ok) throw new Error(r.status === 401 ? "Token inválido ou expirado." : `Bases enviadas, mas o GitHub recusou o aviso de processamento (${r.status}). Tente publicar de novo.`);
}
$("#form-publicar").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "ok") return;
  e.preventDefault();
  let { repo, token } = obterToken();
  const manual = $("#pub-token").value.trim();
  if (!token && !manual) { $("#pub-erro").textContent = MSG_SEM_CONFIG; $("#pub-erro").hidden = false; return; }
  const btn = $("#pub-ok"); btn.disabled = true; btn.textContent = "Enviando…";
  try {
    if (!token) {                                   // plano B: token colado à mão
      repo = $("#pub-repo").value.trim(); token = manual;
      if (!repo) throw new Error("Informe o repositório (dono/nome).");
      if ($("#pub-lembrar").checked) guardarToken(repo, token); else try { localStorage.setItem("cockpit-repo", repo); } catch {}
    }
    const lista = envios();
    const extMain = S.origem === "local" ? S.dash.meta.data_extracao : null;
    const principal = extMain ? { nome: semGz(S.local.nomeAnon), desde: Date.now() } : null;
    const extCub = S.cubLocal && S.cub ? S.cub.meta.data_extracao : null;
    const nvt = CockpitNavegantes.envios();
    for (const x of lista) await enviaAoGitHub(repo, token, x);   // base crua com os dados pessoais esvaziados (repositório público)
    for (const x of nvt) await enviaAoGitHub(repo, token, x);
    // marcadores (disparam a Action em main) só depois de todas as bases; cada lado tem o seu
    const nomes = (l) => l.map((x) => `${nomeSeguro(x.nome)}.gz`);
    if (lista.length) await marcaFila(repo, token, nomes(lista));
    if (nvt.length) await marcaFila(repo, token, nomes(nvt), "cockpit-logistico/data/fila/ultimo_envio_navegantes.json");
    $("#dlg-publicar").close();
    avisoPublicacao("ok", "Publicado para todos ✓ — o painel do time atualiza em ~2 min");
    aguardaPublicacao(repo, extMain, extCub, S.sapLocal.map((x) => x.nomeEnvio), principal,
      nvt.length ? nvt.map((x) => [x.tipo, x.extracao]) : null);
  } catch (err) {
    $("#pub-erro").textContent = err.message; $("#pub-erro").hidden = false;
  } finally { btn.disabled = false; btn.textContent = "Enviar base"; }
});
// nome do arquivo como ele fica no repositório (e, depois, em meta.arquivo do painel): usado no envio e na conferência
const nomeSeguro = (n) => String(n).replace(/[^\w.\-]/g, "_");
function b64DeBuffer(buf) {
  const b = new Uint8Array(buf); let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
// faixa fixa (não some sozinha como o toast): nivel "ok" | "aguarda" | "aviso"
function avisoPublicacao(nivel, texto, acao) {
  const f = $("#faixa-publicado");
  f.dataset.nivel = nivel;
  $("#faixa-publicado-texto").textContent = texto;
  const b = $("#faixa-publicado-acao");
  b.hidden = !acao; if (acao) { b.textContent = acao.rot; b.onclick = acao.fn; }
  f.hidden = false;
}
$("#faixa-publicado-fechar").onclick = () => { $("#faixa-publicado").hidden = true; };
// confere a cada 30 s (até 5 min) se o data/*.json publicado já traz o que foi enviado (leitura do site, sem token)
const PUB_INTERVALO_MS = 30000, PUB_MAX_TENTATIVAS = 10;
let tPub = null;
const semGz = (n) => nomeSeguro(n || "").replace(/\.gz$/i, "");
function aguardaPublicacao(repo, extMain, extCub, sapNomes = [], principal = null, nvt = null) {
  clearInterval(tPub);
  let n = 0;
  tPub = setInterval(async () => {
    if (++n > PUB_MAX_TENTATIVAS) {
      clearInterval(tPub);
      return avisoPublicacao("aviso", "Enviado, mas o painel do time ainda não mostrou a base nova. Confira o andamento no GitHub (aba Actions).",
        { rot: "Abrir Actions", fn: () => window.open(`https://github.com/${repo}/actions`, "_blank", "noopener") });
    }
    const v = extMain ? await buscaVersao() : null;
    const c = extCub ? await buscaCubagem() : null;
    const s = sapNomes.length ? await buscaSap() : null;
    const sapOk = !sapNomes.length || (s && sapNomes.map(nomeSeguro).every((nm) => [s.meta.zsd042 && s.meta.zsd042.arquivo, s.meta.vl06o && s.meta.vl06o.arquivo].includes(nm)));
    // base principal publicada: o versao.json traz o arquivo enviado OU um processamento posterior ao envio
    const mainOk = !extMain || (v && principal && (semGz(v.arquivo) === principal.nome || (dtBR(v.processado_em) || 0) > principal.desde));
    const nv = nvt ? await CockpitNavegantes.versao() : null;
    const nvtOk = !nvt || (nv && nvt.every(([tipo, ext]) => String(nv[tipo] || "").slice(0, 16) >= ext.slice(0, 16)));
    if (mainOk && (!extCub || (c && c.meta.data_extracao >= extCub)) && sapOk && nvtOk) {
      clearInterval(tPub);
      avisoPublicacao("ok", "Painel do time atualizado ✓", { rot: "Ver versão publicada", fn: () => { $("#faixa-publicado").hidden = true; if (nvt) CockpitNavegantes.descarta(); carregaPublicado(); } });
    }
  }, PUB_INTERVALO_MS);
}

// Detecção de base nova: confere data/versao.json (furando o cache do CDN) a cada 60 s com a aba visível e ao voltar
// para a aba. Base nova com o painel publicado na tela: recarrega no lugar. Com importação local ainda não
// publicada: nunca troca por cima, só avisa com o botão "Atualizar".
const VERSAO_INTERVALO_MS = 60000, CUB_SAP_INTERVALO_MS = 180000;
let checandoVersao = false, cubSapEm = 0;
async function checaVersao() {
  if (checandoVersao || document.hidden) return;
  checandoVersao = true;
  try {
    const v = await buscaVersao();
    const k = chaveVersao(v);
    if (!k) return;
    if (!S.dash && S.origem !== "local") { await carregaPublicado(); return; }   // primeira carga falhou: tenta de novo
    if (S.versaoVista == null) { S.versaoVista = k; return; }
    if (k === S.versaoVista) {
      if (S.origem === "publicado" && Date.now() - cubSapEm > CUB_SAP_INTERVALO_MS) { cubSapEm = Date.now(); atualizaCubPublicada(); atualizaSapPublicada(); }
      return;
    }
    if (S.origem === "publicado") {
      const d = await carregaPublicado(true);                               // silencioso: falha de rede não esvazia a tela
      if (!d) return;
      if (!S.cubLocal) S.cub = await buscaCubagem();
      if (!S.sapLocal.length) S.sap = await buscaSap();
      S.versaoVista = chaveVersao(d.meta);
      prepara(d); render();
      toast(`Painel atualizado: base de ${fmtDataHora(d.meta.data_extracao)}.`);
    } else {
      S.versaoVista = k;
      const local = S.origem === "local" || !!S.cubLocal || S.sapLocal.length > 0;
      toast(`Nova base publicada (${fmtDataHora(v.data_extracao)}).`, { rot: "Atualizar", fn: () => {
        if (local && !confirm("Há uma base importada que ainda não foi publicada. Atualizar vai descartá-la. Atualizar mesmo assim?")) return;
        carregaPublicado();
      } });
    }
  } finally { checandoVersao = false; }
}
setInterval(checaVersao, VERSAO_INTERVALO_MS);
setInterval(atualizaFrescor, 30000);

// ============================================================ Scripts SAP (download manual das extrações)
// Os .vbs ficam em scripts_sap/ ao lado do index.html; o LEIAME.txt é lido na hora (sempre da rede) e mostrado como texto puro.
$("#btn-scripts-sap").addEventListener("click", async (e) => {
  e.preventDefault();
  const pre = $("#scripts-sap-leiame");
  $("#dlg-scripts-sap").showModal();
  try {
    const r = await fetch("scripts_sap/LEIAME.txt", { cache: "no-store" });
    pre.textContent = r.ok ? await r.text() : "Instruções indisponíveis no momento.";
  } catch { pre.textContent = "Instruções indisponíveis no momento."; }
});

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
function fechaFrescor() { $("#frescor-pop").hidden = true; $("#frescor").setAttribute("aria-expanded", "false"); }
$("#frescor").onclick = (e) => {
  e.stopPropagation();
  const abrir = $("#frescor-pop").hidden;
  $("#frescor-pop").hidden = !abrir;
  $("#frescor").setAttribute("aria-expanded", String(abrir));
};
document.addEventListener("click", (e) => { if (!e.target.closest(".frescor-wrap")) fechaFrescor(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#frescor-pop").hidden) { fechaFrescor(); $("#frescor").focus(); } });
$("#frescor-atualizar").onclick = async () => {
  const f = $("#frescor"); f.classList.add("girando");
  const d = await carregaPublicado(true);
  if (d && S.origem === "publicado") { if (!S.cubLocal) S.cub = await buscaCubagem(); if (!S.sapLocal.length) S.sap = await buscaSap(); S.versaoVista = chaveVersao(d.meta); prepara(d); render(); }
  setTimeout(() => f.classList.remove("girando"), 400);
  toast(d ? `Base de ${fmtDataHora(d.meta.data_extracao)} carregada${S.offline ? " (sem conexão)" : ""}.` : "Não foi possível buscar a base agora.");
};
// ============================================================ menu lateral
const TELA_GAVETA = matchMedia("(max-width: 900px)");
function rotuloAba(b) { return b.querySelector(".lbl").textContent; }
function ajustaDicasMenu() {
  const recolhida = document.documentElement.classList.contains("side-recolhida") && !TELA_GAVETA.matches;
  $$(".side .abas button, .side .side-btn, .side .frescor").forEach((b) => {
    const l = b.querySelector(".lbl");
    if (recolhida && l) b.title = l.textContent.trim(); else b.removeAttribute("title");
  });
}
function fechaGaveta() { document.documentElement.classList.remove("nav-aberta"); $("#scrim").hidden = true; $("#btn-menu").setAttribute("aria-expanded", "false"); }
$("#btn-menu").onclick = () => {
  const r = document.documentElement;
  if (TELA_GAVETA.matches) {
    const abrir = !r.classList.contains("nav-aberta");
    r.classList.toggle("nav-aberta", abrir); $("#scrim").hidden = !abrir;
    $("#btn-menu").setAttribute("aria-expanded", String(abrir));
    return;
  }
  const recolher = !r.classList.contains("side-recolhida");
  r.classList.toggle("side-recolhida", recolher);
  $("#btn-menu").setAttribute("aria-expanded", String(!recolher));
  $("#btn-menu").setAttribute("aria-label", recolher ? "Expandir menu" : "Recolher menu");
  try { localStorage.setItem("cockpit-side", recolher ? "recolhida" : "aberta"); } catch {}
  ajustaDicasMenu();
  clearTimeout(tResize); tResize = setTimeout(render, 240);
};
$("#scrim").onclick = fechaGaveta;
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.documentElement.classList.contains("nav-aberta")) fechaGaveta(); });
TELA_GAVETA.addEventListener("change", () => { fechaGaveta(); ajustaDicasMenu(); });
(() => {
  let v = null; try { v = localStorage.getItem("cockpit-side"); } catch {}
  if (v === "recolhida") { document.documentElement.classList.add("side-recolhida"); $("#btn-menu").setAttribute("aria-label", "Expandir menu"); }
  $("#btn-menu").setAttribute("aria-expanded", String(!TELA_GAVETA.matches && v !== "recolhida"));
  ajustaDicasMenu();
})();
// voltar ao app confere na hora se há base nova
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  checaVersao();
  if (S.origem === "publicado") atualizaFrescor();
});
addEventListener("online", () => carregaPublicado(true).then((d) => { if (d && S.origem === "publicado") { S.versaoVista = chaveVersao(d.meta); prepara(d); render(); } }));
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
addEventListener("appinstalled", () => { $("#btn-instalar").hidden = true; toast("Cockpit instalado."); });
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
    const avisar = (w) => toast("Nova versão do painel disponível.", { rot: "Atualizar", fn: () => {
      if (temLocal() && !confirm("Há uma base importada que ainda não foi publicada. Atualizar o painel vai descartá-la. Atualizar mesmo assim?")) return;
      w.postMessage("atualizar");
    } });
    if (reg.waiting && navigator.serviceWorker.controller) avisar(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const w = reg.installing;
      w && w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) avisar(w); });
    });
    setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
  }).catch(() => {});
  // recarregar descarta o que foi importado e ainda não publicado: nesse caso pergunta, nunca recarrega sozinho
  const temLocal = () => S.origem === "local" || !!S.cubLocal || S.sapLocal.length > 0 || CockpitNavegantes.temLocal();
  const haviaControlador = !!navigator.serviceWorker.controller;   // 1ª instalação (claim) não é atualização
  let recarregou = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (recarregou || !haviaControlador) return;
    if (temLocal()) {
      toast("Nova versão disponível. Publique a base importada antes de recarregar.",
        { rot: "Recarregar agora", fn: () => { recarregou = true; location.reload(); } });
      return;
    }
    recarregou = true; location.reload();
  });
}

// ============================================================ início
function abaDoHash() {
  const a = location.hash.slice(1), b = a && $(`.abas button[data-aba="${a}"]`);
  if (b && a !== S.aba) b.click();
}
addEventListener("hashchange", abaDoHash);
CockpitNavegantes.iniciar({
  toast, baixaCsv, progresso, consulta: MODO_CONSULTA, ativa: () => S.aba === "navegantes", aoMudar: render,
  barrasH, mostraTip, escondeTip, copiaMatriz, canvasTabela, blobDe, baixa,
  fimProgresso: () => { $("#progresso").hidden = true; },
});
aplicaLinkEquipe();   // antes de abaDoHash: tira #equipe=... da barra de endereço e preserva a aba (#transf)
abaDoHash();
carregaPublicado();
})();

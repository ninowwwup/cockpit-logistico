/* Cockpit Logístico — página da diretoria (/dashboard/): Acompanhamento Geral por canal (MG) e CD Navegantes.
   Lê data/painel_diretoria.json e data/painel_navegantes.json (agregados) e os rebusca a cada 60 s com a aba visível. */
(() => {
"use strict";
const P = CockpitPivot;
const $ = (s) => document.querySelector(s);
const CANAL_COR = { "E-COMMERCE": "var(--s-ecom)", "LOJAS": "var(--s-lojas)", "GARANTIA": "var(--s-garantia)" };
const NOME = { "E-COMMERCE": "E-commerce", "LOJAS": "Lojas", "GARANTIA": "Garantia" };
let dados = null, carimbo = null, filtro = "TODOS", offline = false;
let nvt = null, nvtCarimbo = null, nvtOffline = false, nvtSem = false, aba = "mg";
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

// texto cru: o carimbo é o próprio conteúdo, então qualquer mudança (base WMS ou só SAP) atualiza a tela
async function buscaTexto(url) {
  const r = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

// selo do topo: hora da base da aba aberta
function selo() {
  const nv = aba === "navegantes", d = nv ? nvt : dados, off = nv ? nvtOffline : offline;
  const iso = d && (nv ? [d.meta.zsd042, d.meta.zsd039].map((b) => b && b.data_extracao).filter(Boolean).sort().pop() : d.meta.data_extracao);
  $("#dir-base-txt").innerHTML = iso ? `<span class="longo">Base de </span>${P.esc(P.fmtDataHora(iso))}` : "Sem dados";
  $("#dir-base").dataset.off = off ? "1" : "";
  $("#dir-base").title = off ? "Sem conexão no momento: mostrando a última base carregada" : "Base atualmente publicada";
}

function renderNvt() {
  const raiz = $("#nvt-corpo");
  if (!nvt) return;
  const hora = (b) => (b ? P.fmtDataHora(b.data_extracao) : "–");
  const horas = `ZSD042 ${hora(nvt.meta.zsd042)} · ZSD039 ${hora(nvt.meta.zsd039)}`;
  $("#nvt-contexto").textContent = `Faturado: últimos ${nvt.dias_faturado} dias`;
  const [vOp, vFat] = nvt.volumes, v = nvt.valor, t = nvt.totais_status;
  const card = (rot, valor, det, hero) => `<div class="kpi${hero ? " hero" : ""}"><div class="rotulo">${rot}</div><div class="valor">${valor}</div><div class="det">${det}</div></div>`;
  const antigas = nvt.operacao_antigas, base = [nvt.meta.zsd042, nvt.meta.zsd039].map((b) => b && b.data_extracao).filter(Boolean).sort().pop() || nvt.meta.processado_em;
  raiz.innerHTML = `<div class="kpis dir-kpis">
      ${card("Em Operação · sem NF", P.fmt(t[0]), `${P.fmt(vOp)} peças · ${brl.format(v[0])}`, true)}
      ${card("Faturado · com NF", P.fmt(t[1]), `${P.fmt(vFat)} volumes · ${brl.format(v[1])}`)}
      ${card("Total de remessas", P.fmt(nvt.total), `${brl.format(v[0] + v[1])} · ${nvt.total ? Math.round((100 * t[1]) / nvt.total) : 0}% faturado`)}
    </div>
    ${antigas ? `<p class="dir-alerta" role="status">${P.fmt(antigas)} remessa${antigas > 1 ? "s" : ""} em operação há mais de 1 dia</p>` : ""}
    ${P.secaoHtml({
      canal: "E-COMMERCE", modo: "nvt", canto: `DATA ${P.fmtDiaLongo(base.slice(0, 10))}`, dica: "Data da remessa", totalRotulo: "remessas", vazio: "Nenhuma remessa.",
      rodape: `Depósitos: ${nvt.depositos.join(", ")} · data de referência = data da remessa · base extraída em ${P.fmtDataHora(base)}`,
      p: { st: nvt.status, linhas: nvt.linhas, totCol: nvt.totais_status, total: nvt.total, deps: nvt.depositos },
    })}`;
  const notas = [horas, ...(nvt.avisos || [])];
  if (nvt.em_transicao) notas.push(`${P.fmt(nvt.em_transicao)} em transição, fora dos totais`);
  if (nvtOffline) notas.push("Sem conexão: última base carregada");
  $("#nvt-nota").textContent = notas.join(" · ");
}

async function carregaNvt() {
  try {
    const txt = await buscaTexto("../data/painel_navegantes.json");
    const mudou = txt !== nvtCarimbo || nvtOffline;
    if (txt !== nvtCarimbo) { nvt = JSON.parse(txt); nvtCarimbo = txt; }
    nvtOffline = false; nvtSem = false;
    if (mudou) renderNvt();
  } catch (e) {
    if (!nvt) {
      nvtSem = true;
      $("#nvt-corpo").innerHTML = `<div class="dir-aviso">${String(e.message) === "HTTP 404" ? "Nenhuma base de Navegantes importada." : "Não foi possível carregar Navegantes agora."}</div>`;
    } else if (!nvtOffline) { nvtOffline = true; renderNvt(); }
  }
  selo();
}

function mostra(nome) {
  aba = nome === "navegantes" ? "navegantes" : "mg";
  document.querySelectorAll('#dir-abas [role="tab"]').forEach((b) => {
    const ativo = b.dataset.aba === aba;
    b.setAttribute("aria-selected", String(ativo)); b.tabIndex = ativo ? 0 : -1;
  });
  $("#painel-mg").hidden = aba !== "mg";
  $("#painel-nvt").hidden = aba !== "navegantes";
  if (dados || nvt || nvtSem) selo();
}

function render() {
  const raiz = $("#dir-canais");
  if (!dados) return;
  const base = P.fmtDataHora(dados.meta.data_extracao), dia = dados.meta.data_extracao.slice(0, 10);
  selo();
  $("#dir-nota").textContent = offline ? "Sem conexão no momento: mostrando a última base carregada. A página tenta de novo sozinha." : "";
  const chips = $("#dir-chips");
  chips.hidden = false;
  chips.innerHTML = [["TODOS", "Todos"], ...dados.canais.map((c) => [c.canal, NOME[c.canal] || c.canal])]
    .map(([k, n]) => `<button type="button" data-canal="${P.esc(k)}" aria-pressed="${filtro === k}">${k !== "TODOS" ? `<i style="background:${CANAL_COR[k] || "var(--axis)"}"></i>` : ""}${P.esc(n)}</button>`).join("");
  raiz.innerHTML = dados.canais.filter((c) => filtro === "TODOS" || c.canal === filtro).map((c) => P.secaoHtml({
    canal: c.canal, hoje: dia, baseTxt: base, cadastro: c.referencia === "Cadastrada em", sap: c.sap, sapLink: false,
    p: { st: c.status, linhas: c.linhas, totCol: c.totais_status, total: c.total, deps: c.depositos },
  })).join("");
}

// a cada 60 s (aba visível) busca painel_diretoria.json (poucos KB); só redesenha se o conteúdo mudou.
// Falha de rede: mantém a última tabela na tela, com o aviso de "sem conexão".
async function carrega() {
  try {
    const txt = await buscaTexto("../data/painel_diretoria.json");
    const mudou = txt !== carimbo || offline;
    if (txt !== carimbo) { dados = JSON.parse(txt); carimbo = txt; }
    offline = false;
    if (mudou) render();
  } catch (e) {
    if (!dados) { $("#dir-canais").innerHTML = `<div class="dir-aviso">Não foi possível carregar o acompanhamento agora. A página tenta de novo sozinha.</div>`; selo(); return; }
    if (!offline) { offline = true; render(); }
  }
}
const carregaTudo = () => { if (!document.hidden) { carrega(); carregaNvt(); } };
setInterval(carregaTudo, 60000);
document.addEventListener("visibilitychange", carregaTudo);

$("#dir-abas").addEventListener("click", (e) => {
  const b = e.target.closest('[role="tab"]');
  if (b) { history.replaceState(null, "", b.dataset.aba === "mg" ? location.pathname : "#navegantes"); mostra(b.dataset.aba); }
});
$("#dir-abas").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const b = $(aba === "mg" ? "#tab-nvt" : "#tab-mg");
  b.click(); b.focus();
});
addEventListener("hashchange", () => mostra(location.hash.slice(1)));

$("#dir-chips").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-canal]");
  if (b) { filtro = b.dataset.canal; render(); }
});
$("#btn-tema").addEventListener("click", () => {
  const r = document.documentElement, t = r.dataset.theme === "dark" ? "light" : "dark";
  r.dataset.theme = t; r.dataset.temaEscolhido = "1";
  document.querySelector('meta[name="theme-color"]').content = t === "dark" ? "#071F4D" : "#0A2F6E";
  try { localStorage.setItem("cockpit-tema", t); } catch {}
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
  if (!document.documentElement.dataset.temaEscolhido) document.documentElement.dataset.theme = e.matches ? "dark" : "light";
});

mostra(location.hash.slice(1));
carrega();
carregaNvt();
})();

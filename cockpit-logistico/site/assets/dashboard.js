/* Cockpit Logístico — página da diretoria (/dashboard/): só o Acompanhamento Geral por canal.
   Lê data/painel_diretoria.json (agregado, sem pedidos) e confere data/versao.json a cada 60 s com a aba visível. */
(() => {
"use strict";
const P = CockpitPivot;
const $ = (s) => document.querySelector(s);
const CANAL_COR = { "E-COMMERCE": "var(--s-ecom)", "LOJAS": "var(--s-lojas)", "GARANTIA": "var(--s-garantia)" };
const NOME = { "E-COMMERCE": "E-commerce", "LOJAS": "Lojas", "GARANTIA": "Garantia" };
let dados = null, filtro = "TODOS", offline = false;

async function buscaJson(url) {
  const r = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function render() {
  const raiz = $("#dir-canais");
  if (!dados) return;
  const base = P.fmtDataHora(dados.meta.data_extracao), dia = dados.meta.data_extracao.slice(0, 10);
  $("#dir-base-txt").innerHTML = `<span class="longo">Base de </span>${P.esc(base)}`;
  $("#dir-base").dataset.off = offline ? "1" : "";
  $("#dir-base").title = offline ? "Sem conexão no momento: mostrando a última base carregada" : "Base do Senior WMS atualmente publicada";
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

async function carrega() {
  try { dados = await buscaJson("../data/painel_diretoria.json"); offline = false; }
  catch (e) {
    if (!dados) { $("#dir-canais").innerHTML = `<div class="dir-aviso">Não foi possível carregar o acompanhamento agora. A página tenta de novo sozinha.</div>`; $("#dir-base-txt").textContent = "Sem dados"; return; }
    offline = true;   // mantém a última tabela na tela
  }
  render();
}

// a cada 60 s (aba visível) confere o arquivo minúsculo versao.json; só recarrega o painel se a base mudou
async function confere() {
  if (document.hidden) return;
  try {
    const v = await buscaJson("../data/versao.json");
    if (!dados || v.data_extracao !== dados.meta.data_extracao || v.processado_em !== dados.meta.processado_em) return carrega();
    if (offline) { offline = false; render(); }
  } catch (e) {
    if (dados && !offline) { offline = true; render(); }
    else if (!dados) carrega();
  }
}
setInterval(confere, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) confere(); });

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

carrega();
})();

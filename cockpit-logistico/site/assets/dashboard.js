/* Cockpit Logístico — página da diretoria (/dashboard/): só o Acompanhamento Geral por canal.
   Lê data/painel_diretoria.json (agregado, sem pedidos) e o rebusca a cada 60 s com a aba visível. */
(() => {
"use strict";
const P = CockpitPivot;
const $ = (s) => document.querySelector(s);
const CANAL_COR = { "E-COMMERCE": "var(--s-ecom)", "LOJAS": "var(--s-lojas)", "GARANTIA": "var(--s-garantia)" };
const NOME = { "E-COMMERCE": "E-commerce", "LOJAS": "Lojas", "GARANTIA": "Garantia" };
let dados = null, carimbo = null, filtro = "TODOS", offline = false;

// texto cru: o carimbo é o próprio conteúdo, então qualquer mudança (base WMS ou só SAP) atualiza a tela
async function buscaTexto(url) {
  const r = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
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
    if (!dados) { $("#dir-canais").innerHTML = `<div class="dir-aviso">Não foi possível carregar o acompanhamento agora. A página tenta de novo sozinha.</div>`; $("#dir-base-txt").textContent = "Sem dados"; return; }
    if (!offline) { offline = true; render(); }
  }
}
setInterval(() => { if (!document.hidden) carrega(); }, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) carrega(); });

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

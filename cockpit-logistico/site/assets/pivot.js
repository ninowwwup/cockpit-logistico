/* Cockpit Logístico — tabela do Acompanhamento Geral por canal (data de referência x status), compartilhada pelo
   painel (app.js) e pela página da diretoria (dashboard/). Só desenha o HTML a partir de números já agregados. */
(function (raiz) {
"use strict";

const nf = new Intl.NumberFormat("pt-BR");
const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const pad = (n) => String(n).padStart(2, "0");
const fmt = (v) => (v == null || isNaN(v) ? "–" : nf.format(Math.round(v)));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmtDiaCurto = (ymd) => { const [, m, d] = ymd.split("-"); return `${pad(+d)}/${MES[+m - 1]}`; };
const fmtDiaLongo = (ymd) => { const [a, m, d] = ymd.split("-"); return `${d}/${m}/${a}`; };
// datas da base estão em horário de Brasília: o texto ISO é lido como está (dd/mm hh:mm)
const fmtDataHora = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 13)}:${iso.slice(14, 16)}` : "–");

const DICA_REF = "E-commerce conta da data de emissão (\"Emitido em\"), que não tem hora: idade, prazo e aging partem de 00:00 daquele dia. Lojas e Garantia contam do cadastro (data e hora). Se o pedido de E-commerce vem sem \"Emitido em\", usa o cadastro.";

// rodapé do SAP; `link` só no painel (leva à aba Integração SAP, que a página da diretoria não tem)
function sapHtml(c, canal, link) {
  return `<div class="pivot-rodape pivot-sap">SAP: <b>${fmt(c.pend)}</b> pendente${c.pend === 1 ? "" : "s"} de integração no WMS · <b>${fmt(c.bloq)}</b> bloqueada${c.bloq === 1 ? "" : "s"} no SAP${link ? ` · <a href="#sap" data-sap-canal="${esc(canal)}">ver remessas</a>` : ""}</div>`;
}

/* o: { canal, p: { st, etapas?, linhas: [{d, v}], totCol, total, deps }, hoje: "AAAA-MM-DD", cadastro: bool,
        baseTxt, modo = "cockpit", acoes = "" (HTML dos botões do título), sap: {pend, bloq} | null, sapLink: bool }
   Opcionais (Navegantes): fmt(valor), rot(d) = rótulo da linha, canto = 1º cabeçalho, dica, totalRotulo, vazio, rodape. */
function secaoHtml(o) {
  const { canal: c, p } = o, modo = o.modo || "cockpit";
  const f = o.fmt || fmt, dica = o.dica ?? DICA_REF;
  const maxCel = Math.max(1, ...p.linhas.flatMap((l) => l.v));
  const heat = (v) => (v ? `style="background: rgba(var(--heat), ${(0.06 + 0.32 * (v / maxCel)).toFixed(3)})"` : "");
  const th = (s, i) => p.etapas ? `<th class="th-wms"><small>etapa ${p.etapas[i]}</small>${esc(s)}</th>` : `<th>${esc(s)}</th>`;
  return `<section class="pivot" data-canal="${esc(c)}" data-modo="${esc(modo)}">
      <div class="pivot-titulo"><h2>${esc(c)}<span class="total">${f(p.total)} ${esc(o.totalRotulo ?? "em aberto")}</span></h2>${o.acoes || ""}</div>
      ${p.linhas.length ? `<div class="tabela-wrap"><table>
        <thead><tr><th title="${esc(dica)}">${o.canto != null ? esc(o.canto) : `DATA ${fmtDiaLongo(o.hoje)}`}</th>${p.st.map(th).join("")}<th>Total Geral</th></tr></thead>
        <tbody>${p.linhas.map((l) => `<tr><td>${o.rot ? esc(o.rot(l.d)) : fmtDiaCurto(l.d)}</td>${l.v.map((v) => `<td class="cel" ${heat(v)}>${v ? f(v) : ""}</td>`).join("")}<td class="tot">${f(l.v.reduce((a, b) => a + b, 0))}</td></tr>`).join("")}
        <tr class="tot"><td>Total Geral</td>${p.totCol.map((v) => `<td>${f(v)}</td>`).join("")}<td>${f(p.total)}</td></tr></tbody>
      </table></div>` : `<div class="vazio">${esc(o.vazio || "Nenhum pedido em aberto neste canal.")}</div>`}
      ${modo === "cockpit" && o.sap ? sapHtml(o.sap, c, o.sapLink) : ""}
      <div class="pivot-rodape">${o.rodape != null ? esc(o.rodape) : `Depósitos: ${p.deps.map(esc).join(", ") || "–"} · <span title="${esc(DICA_REF)}">data de referência = ${o.cadastro ? "Cadastrada em" : "Emitido em (sem hora, conta de 00:00)"}</span> · base extraída em ${esc(o.baseTxt)}`}</div>
    </section>`;
}

const api = { secaoHtml, sapHtml, fmt, esc, fmtDiaCurto, fmtDiaLongo, fmtDataHora, DICA_REF };
if (typeof module === "object" && module.exports) module.exports = api;
else raiz.CockpitPivot = api;
})(typeof self !== "undefined" ? self : this);

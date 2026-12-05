/* Link de configuração da equipe: funções puras (sem DOM, sem rede) para montar e ler o link
   https://.../#equipe=<payload>, onde payload = base64url de JSON {"v":1,"repo":"dono/repositorio","token":"..."}.
   Só vai no fragmento da URL (#...): o navegador nunca o envia a servidor nenhum.
   Roda no navegador (window.CockpitEquipe) e no Node (module.exports) para teste. Nunca registra o token. */
(function (raiz) {
  "use strict";
  const CHAVE = "equipe";
  const RE_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
  const RE_TOKEN = /^[A-Za-z0-9_-]{20,255}$/;

  function paraB64Url(texto) {
    const bytes = new TextEncoder().encode(texto);
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function deB64Url(b64u) {
    const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/");
    const s = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    return new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0)));
  }

  function codificar({ repo, token }) {
    return paraB64Url(JSON.stringify({ v: 1, repo, token }));
  }

  // payload -> { ok: true, repo, token } | { ok: false, erro }   (a mensagem de erro nunca traz o conteúdo)
  // repoEsperado (o repositório que serve o site): se informado, o link só vale para ele (sem diferenciar maiúsculas).
  function decodificar(payload, repoEsperado) {
    let o;
    try { o = JSON.parse(deB64Url(String(payload || ""))); } catch { return { ok: false, erro: "Link da equipe ilegível." }; }
    if (!o || o.v !== 1) return { ok: false, erro: "Versão do link da equipe não reconhecida." };
    if (typeof o.repo !== "string" || !RE_REPO.test(o.repo)) return { ok: false, erro: "Repositório do link da equipe inválido." };
    if (repoEsperado !== undefined && (!repoEsperado || o.repo.toLowerCase() !== String(repoEsperado).toLowerCase()))
      return { ok: false, erro: "Este link é de outro repositório e não vale para este painel." };
    if (typeof o.token !== "string" || !RE_TOKEN.test(o.token)) return { ok: false, erro: "Token do link da equipe inválido." };
    return { ok: true, repo: o.repo, token: o.token };
  }

  // "#transf&equipe=abc" -> { payload: "abc", resto: "#transf" } · "#equipe=abc" -> { payload: "abc", resto: "" }
  function extrairDoHash(hash) {
    const partes = String(hash || "").replace(/^#/, "").split("&").filter(Boolean);
    let payload = null;
    const resto = [];
    for (const p of partes) {
      if (p.startsWith(CHAVE + "=")) payload = p.slice(CHAVE.length + 1);
      else resto.push(p);
    }
    return { payload, resto: resto.length ? "#" + resto.join("&") : "" };
  }

  // URL da página (sem fragmento nem query) + #equipe=...
  function montarLink(urlAtual, cfg) {
    const base = String(urlAtual).split("#")[0].split("?")[0];
    return `${base}#${CHAVE}=${codificar(cfg)}`;
  }

  const api = { codificar, decodificar, extrairDoHash, montarLink };
  raiz.CockpitEquipe = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);

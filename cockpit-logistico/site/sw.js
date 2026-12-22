/* Service worker do Cockpit Logístico.
   - Interface (HTML/CSS/JS/ícones): disponível offline, atualizada em segundo plano.
   - Dados (data/*.json): sempre tenta a rede primeiro; sem conexão, usa a última base salva no aparelho.
   - scripts_sap/ (scripts .vbs e LEIAME.txt): direto da rede, sem cache.
   - Python no navegador (Pyodide) e API do GitHub: nunca passam pelo cache. */
// VERSAO = hash do código (site, pipeline, regras), carimbado por processar.py: publicar dados NÃO muda a versão,
// então uma base nova não dispara "Nova versão do painel". Sem carimbo (site aberto direto da pasta) fica "dev".
const VERSAO = "__VERSAO__";
const CACHE_APP = `cockpit-app-${VERSAO}`;
const CACHE_DADOS = "cockpit-dados";
const CACHE_FONTES = "cockpit-fontes";

const APP = [
  "./", "index.html", "manifest.webmanifest",
  `assets/app.css?v=${VERSAO}`, `assets/app.js?v=${VERSAO}`, `assets/equipe.js?v=${VERSAO}`, `assets/pivot.js?v=${VERSAO}`, `assets/navegantes.js?v=${VERSAO}`,
  "icons/logo.svg", "icons/favicon.svg", "icons/favicon-32.png",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE_APP);
    // um arquivo ausente (ex.: ícone PNG) não impede a instalação
    await Promise.all(APP.map((u) => c.add(new Request(u, { cache: "reload" })).catch(() => null)));
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const nomes = await caches.keys();
    await Promise.all(nomes.filter((n) => n.startsWith("cockpit-app-") && n !== CACHE_APP).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (e) => {
  if (e.data === "atualizar") self.skipWaiting();
});

// chave do cache sem a query: data/x.json?t=123 e data/x.json são o mesmo recurso (o ?t= só fura o CDN)
function semQuery(req) {
  const u = new URL(req.url);
  u.search = "";
  return u.toString();
}

async function redePrimeiro(req, cacheNome, timeoutMs) {
  const chave = semQuery(req);
  const cache = await caches.open(cacheNome);
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const r = await fetch(req, { signal: ctrl.signal, cache: "no-store" });
    clearTimeout(t);
    if (r.ok) cache.put(chave, r.clone());
    return r;
  } catch (err) {
    const salvo = await cache.match(chave);
    if (!salvo) throw err;
    // marca a resposta para o app mostrar o aviso "sem conexão"
    const h = new Headers(salvo.headers);
    h.set("X-Cockpit-Offline", "1");
    return new Response(await salvo.blob(), { status: 200, headers: h });
  }
}

async function cacheDepoisRede(req, cacheNome) {
  const cache = await caches.open(cacheNome);
  const salvo = await cache.match(req, { ignoreSearch: true });
  // revalida de verdade (sem servir a cópia velha do cache HTTP do navegador)
  const rede = fetch(req, { cache: "no-cache" }).then((r) => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
  return salvo || (await rede) || Response.error();
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(cacheDepoisRede(req, CACHE_FONTES));
    return;
  }
  if (url.origin !== self.location.origin) return;        // Pyodide (CDN), GitHub API etc.
  if (url.pathname.includes("/py/") || url.pathname.endsWith("worker.js")) return;

  if (url.pathname.includes("/scripts_sap/")) return;      // scripts .vbs e LEIAME: sempre da rede, nunca do cache

  if (url.pathname.includes("/data/")) {
    e.respondWith(redePrimeiro(req, CACHE_DADOS, 8000));
    return;
  }
  if (url.pathname.includes("/dashboard/")) return;       // link da diretoria: página própria, sempre da rede
  if (req.mode === "navigate") {
    e.respondWith(redePrimeiro(req, CACHE_APP, 6000).catch(async () =>
      (await caches.match("index.html", { ignoreSearch: true })) || Response.error()));
    return;
  }
  e.respondWith(cacheDepoisRede(req, CACHE_APP));
});

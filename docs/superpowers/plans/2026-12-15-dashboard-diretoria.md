# Link da diretoria (/dashboard/) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Página `/dashboard/` só com as tabelas do Acompanhamento Geral por canal, alimentada por um JSON agregado e atualizada sozinha.

**Architecture:** O pipeline (`cockpit-logistico/pipeline/processar.py` + `cockpit.py`) escreve `data/publicado/painel_diretoria.json`; `build_site` já copia `publicado/` para `_site/data/` e `site/` inteiro. A página nova reutiliza `assets/app.css` e um renderizador de tabelas extraído de `assets/app.js` para um módulo compartilhado.

**Tech Stack:** Python 3.12 + pandas 2.2.3, JS puro, GitHub Pages.

**Spec:** `docs/superpowers/specs/2026-12-15-dashboard-diretoria-design.md`

## Global Constraints
- Repositório público: o JSON da diretoria só tem agregados (nada de pedido, cliente, remessa).
- Testes: `C:/Users/franc/AppData/Local/Temp/claude/s/969543546485/scratchpad/venv/Scripts/python -m pytest -q` em `cockpit-logistico` verde (hoje 188); `node --check` limpo.
- O painel principal (`site/index.html` + `app.js`) continua idêntico para o usuário.
- Commits pt-BR com prefixos do projeto e `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; sem push.

## Review Focus
1. Sem `sap.json` publicado → página mostra as tabelas e omite a linha SAP, sem erro.
2. Canal sem pedidos em aberto → bloco do canal mostra "0 em aberto" (ou some), sem quebrar o layout.
3. Números da página = números da aba Acompanhamento Geral do painel para a mesma base (mesmo renderizador, mesma fonte).
4. Falha de rede no refresh → mantém a última tabela na tela.
5. Celular 375 px → tabelas com rolagem própria, sem rolagem lateral da página.

---

### Task 1: JSON da diretoria + página /dashboard/

**Files:**
- Modify: `cockpit-logistico/pipeline/processar.py` (e `cockpit.py` se a agregação morar lá), `cockpit-logistico/site/assets/app.js`, `cockpit-logistico/README.md`
- Create: `cockpit-logistico/site/dashboard/index.html`, `cockpit-logistico/site/assets/<renderizador compartilhado>.js`, `cockpit-logistico/site/assets/dashboard.js`
- Test: `cockpit-logistico/tests/test_dashboard_diretoria.py` (novo), `cockpit-logistico/tests/test_site.py`

**Interfaces:**
- Produces: `escrever_painel_diretoria(dados: Path) -> dict | None` em `processar.py`, chamada onde `escrever_versao` é chamada; grava `publicado/painel_diretoria.json` com `meta` {data_extracao, processado_em, arquivo} e `canais` (lista ordenada E-COMMERCE, LOJAS, GARANTIA, cada um com os dados que a tabela precisa + `sap` {pend, bloq} ou null).

- [ ] Step 1: Testes que falham: `test_painel_diretoria_escrito` (após processar uma base de teste existe o JSON com meta e os 3 canais); `test_painel_diretoria_so_agregados` (nenhuma chave/valor de pedido, remessa, destinatário ou transportadora por pedido no JSON); `test_totais_batem_com_acompanhamento` (total por canal = soma de `dashboard.json["acompanhamento"]` do canal sem expedidos/cancelados); `test_sem_sap_sap_null`; `test_pagina_dashboard` (em `test_site.py`: `site/dashboard/index.html` existe, tem `noindex`, `og:title` "Cockpit Logístico · Acompanhamento Geral", carrega `../data/painel_diretoria.json`, não contém `Plano de ação`, `Importar base`, `Publicar`, nem link para `../index.html`/`../#`).
- [ ] Step 2: Rodar e ver falhar.
- [ ] Step 3: Implementar `escrever_painel_diretoria` e chamá-la junto de `escrever_versao`.
- [ ] Step 4: Extrair de `app.js` o renderizador das tabelas por canal (`renderPivots` e o que ele usa para o modo "cockpit", incluindo o rodapé SAP com opção de omitir o link "ver remessas") para o módulo compartilhado, usado pelo painel e pela página nova. O painel principal deve renderizar exatamente como antes.
- [ ] Step 5: Página `site/dashboard/index.html` + `assets/dashboard.js`: cabeçalho, data/hora da base, chips de canal, tabelas, checagem de `../data/versao.json?t=` a cada 60 s com a aba visível (recarrega `painel_diretoria.json?t=`), tema claro/escuro, sem service worker, CSP equivalente à do painel.
- [ ] Step 6: Conferir no navegador (build em pasta temporária com `processar.py --build-site`, servir e abrir `/dashboard/` e o painel): números iguais à aba Acompanhamento Geral, celular 375 px sem rolagem lateral. Print em `C:\Users\franc\Documents\PROJETOS MIDEA\Cockpit Operations Overview\Claude outputs\preview_dashboard_diretoria.png`.
- [ ] Step 7: Suite completa + `node --check`; README com o link; commits.

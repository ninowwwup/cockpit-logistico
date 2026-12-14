# Publicação, autolimpeza do histórico e Open Graph — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Toda base enviada vira o painel de todos em ~1 min, o histórico se limpa sozinho e o repositório para de crescer, e o link compartilhado mostra a Visão gerencial.

**Architecture:** Pipeline Python (`cockpit-logistico/pipeline/processar.py`, `cockpit.py`) roda na Action e no navegador (Pyodide). Dados gerados passam a viver no branch `dados` (um commit órfão por execução); `main` fica só com código. O site lê `data/versao.json` furando o cache do CDN para detectar base nova.

**Tech Stack:** Python 3.12 + pandas (compatível com 2.2.3), JS puro, GitHub Actions + Pages, git.

**Spec:** `docs/superpowers/specs/2026-12-14-publicacao-historico-og-design.md`

## Global Constraints
- Repositório público: nenhum dado pessoal novo; anonimização atual intocada.
- `py -3 -m pytest` em `cockpit-logistico` verde ao fim de cada task; `node --check` limpo em todo JS alterado.
- Commits em pt-BR com prefixos do projeto (`Pipeline:`, `Painel:`, `Regras:`, `Workflow:`, `Docs:`), terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. **Sem push** (o revisor faz).
- Não tocar `cockpit-logistico/data/**` versionado (exceto onde a task diz).
- `setup/publicar.yml` é gerado por `setup/gerar_publicar.py` a partir de `.github/workflows/publicar.yml` — editar só o original e regenerar.

## Review Focus
1. Base menor que a anterior (ex.: 6.760 contra 51.859 linhas) → publica normalmente, sem banner de "parcial".
2. Upload no navegador acontecendo durante a Action → a Action não apaga o upload com o push forçado de `dados` (lease recusado → refaz).
3. Retenção com base de cubagem/SAP mais antiga que 7 dias e nenhuma mais nova → a última de cada tipo é mantida (cruzamento não some).
4. Painel aberto com importação local não publicada → `versao.json` novo não recarrega por cima; só mostra toast com "Atualizar".
5. `historico.json` após a retenção → mantém as linhas de KPIs até 90 dias mesmo sem a pasta da base.

---

### Task 1: Publicação sem trava e detecção rápida de base nova

**Files:**
- Modify: `cockpit-logistico/pipeline/processar.py`, `cockpit-logistico/config/regras.json`, `cockpit-logistico/site/assets/app.js`, `cockpit-logistico/site/sw.js`, `cockpit-logistico/site/index.html` (só se o banner de parcial estiver lá), `cockpit-logistico/README.md`
- Test: `cockpit-logistico/tests/test_publicacao.py`, `cockpit-logistico/tests/test_processar.py`

**Interfaces:**
- Produces: `data/publicado/versao.json` = `{"processado_em": str, "data_extracao": str, "arquivo": str, "linhas": int, "periodo": {"inicio": str, "fim": str}}`, escrito por `escrever_versao(dados: Path) -> dict` em `processar.py` sempre que `dashboard.json` é salvo, e copiado no `build_site`.

- [ ] Step 1: Testes que falham: `test_base_menor_publica` (processar base A de 200 linhas e depois B de 20 → `publicado/dashboard.json` tem `meta.arquivo` de B e não tem `meta.base_parcial`); `test_versao_json_escrito` (após processar, `publicado/versao.json` existe com as chaves acima e `data_extracao` igual à do dashboard); `test_build_site_copia_versao`.
- [ ] Step 2: Rodar e ver falhar.
- [ ] Step 3: Remover a trava: apagar `avaliar_base_parcial`, o argumento `aceitar_parcial`/`--aceitar-base-parcial`, o uso de `meta.base_parcial` em `aplicar_avisos`, e a seção `sanidade_base` de `regras.json`. Subir `versao_regras` para `"2026-12-14"` (força o reprocessamento que publica a base de 14/12 12:00). Implementar `escrever_versao`.
- [ ] Step 4: Site: (a) todo `fetch("data/…")` passa a usar `?t=${Date.now()}`; (b) `sw.js` `redePrimeiro` grava/consulta o cache com a URL sem query; (c) troca o `setInterval` de 3 min por checagem de `data/versao.json?t=` a cada 60 s com a aba visível e no `visibilitychange`; se `data_extracao` ou `processado_em` mudou: com `S.origem === "publicado"` recarrega os dados no lugar (`carregaPublicado()`) e mostra toast "Painel atualizado: base de dd/mm hh:mm"; com importação local não publicada, só toast com botão "Atualizar"; (d) `aguardaPublicacao` usa `versao.json` (`arquivo` igual ao enviado OU `processado_em` posterior ao envio) para dar "Painel do time atualizado ✓"; (e) remover banner/estado de base parcial; no popover do selo WMS mostrar "N linhas · período dd/mm–dd/mm" a partir de `versao.json`/`meta.periodo_base`.
- [ ] Step 5: `py -3 -m pytest` e `node --check site/assets/app.js site/sw.js` verdes. README: trocar a explicação da trava por "toda base publicada vira o painel; o período depende do filtro da exportação".
- [ ] Step 6: Commits (`Pipeline:` / `Painel:` / `Docs:`).

### Task 2: Branch `dados` + retenção automática

Depende da Task 1 (mesmos arquivos).

**Files:**
- Modify: `.github/workflows/publicar.yml` (+ regenerar `cockpit-logistico/setup/publicar.yml`), `cockpit-logistico/pipeline/processar.py`, `cockpit-logistico/config/regras.json`, `cockpit-logistico/site/assets/app.js` (`enviaAoGitHub`), `cockpit-logistico/README.md`, `.gitignore`
- Test: `cockpit-logistico/tests/test_retencao.py` (novo), `cockpit-logistico/tests/test_workflow.py`

**Interfaces:**
- Consumes: `escrever_versao` (Task 1).
- Produces: `aplicar_retencao(dados: Path, regras: dict, agora: datetime) -> dict` (contagem do que foi apagado por tipo) em `processar.py`, chamada no fim de `main()` antes do `build_site`; `regras.json › retencao_historico = {"dias_bases_completas": 7, "dias_indice_kpis": 90}`.

- [ ] Step 1: Testes que falham em `test_retencao.py`: `test_apaga_pastas_antigas` (bases de 1 e 10 dias atrás → só a de 1 dia fica em `historico/`); `test_indice_mantem_kpis` (entrada de 10 dias continua em `publicado/historico.json`; de 100 dias sai); `test_mantem_ultima_de_cada_tipo` (cubagem e SAP com só uma base de 20 dias → continuam); `test_nunca_apaga_publicada` (pasta referenciada pelo dashboard publicado nunca sai).
- [ ] Step 2: Rodar e ver falhar.
- [ ] Step 3: Implementar `aplicar_retencao` para `historico/`, `historico_cubagem/`, `historico_sap/` (apagar pastas de data vazias). `base_anterior` e reprocessamentos já toleram pasta ausente — conferir e cobrir com teste se não.
- [ ] Step 4: Upload no navegador: `enviaAoGitHub` grava em `cockpit-logistico/data/entrada/<nome>.gz` com `branch: "dados"` no GET (`?ref=dados`) e no PUT.
- [ ] Step 5: Workflow:
  - Gatilhos: `push` em `main` (paths de código/config/workflow) e em `dados` (paths `cockpit-logistico/data/entrada/**`); `workflow_dispatch` mantido; `concurrency` mantido.
  - Checkout de `main` (código). Depois `git fetch origin dados` e, se existir, extrair `cockpit-logistico/data` de `origin/dados` para a árvore de trabalho; guardar `BASE_SHA=$(git rev-parse origin/dados)`.
  - Rodar `python pipeline/processar.py --build-site _site --reprocessar-se-mudou` (já aplica retenção e apaga a entrada).
  - Publicar `dados`: árvore só com `cockpit-logistico/data/**` (sem `entrada/`) em commit órfão (`git commit-tree` sobre um índice temporário), mensagem "Base processada em dd/mm hh:mm por ${GITHUB_ACTOR}"; `git push --force-with-lease=dados:$BASE_SHA origin <commit>:refs/heads/dados`. Recusado → refetch, re-extrair, reprocessar, até 3 tentativas.
  - Pages a partir de `_site` como hoje.
  - `test_workflow.py`: conferir gatilho em `dados`, `--force-with-lease`, e que `setup/publicar.yml` bate com o gerado.
- [ ] Step 6: `.gitignore` em `main`: `cockpit-logistico/data/historico*/`, `cockpit-logistico/data/publicado/`, `cockpit-logistico/data/rejeitados/`, `cockpit-logistico/data/entrada/`. README: seção "Onde ficam os dados" (branch `dados`, retenção 7/90 dias).
- [ ] Step 7: `py -3 -m pytest` verde; commits (`Pipeline:` / `Workflow:` / `Painel:` / `Docs:`). **Não** criar o branch `dados` nem apagar dados do `main` — isso é a Task 4.

### Task 3: Open Graph com a Visão gerencial

Independente das Tasks 1–2 (só `<head>` do `index.html` e imagem nova).

**Files:**
- Create: `cockpit-logistico/site/og/cockpit-og.jpg`
- Modify: `cockpit-logistico/site/index.html` (`<head>`), `cockpit-logistico/pipeline/processar.py` só se `build_site` não copiar a pasta `og/`
- Test: `cockpit-logistico/tests/test_site.py`

- [ ] Step 1: Teste que falha: `test_open_graph` — `index.html` tem `og:title`, `og:description`, `og:image` = `https://ninowwwup.github.io/cockpit-logistico/og/cockpit-og.jpg`, `og:image:width` 1200, `og:image:height` 630, `og:url`, `og:type` website, `og:locale` pt_BR, `twitter:card` summary_large_image; e `site/og/cockpit-og.jpg` existe, < 300 KB, 1200×630 (ler dimensões do cabeçalho JPEG).
- [ ] Step 2: Gerar o print: abrir https://ninowwwup.github.io/cockpit-logistico/ (aba Visão gerencial, tema claro) em Chrome headless com viewport 1200×630 e salvar JPEG qualidade ~80. Só agregados aparecem nessa tela.
- [ ] Step 3: Tags no `<head>`; título "Cockpit Logístico · Visão gerencial", descrição curta em pt-BR sobre acompanhamento da operação (WMS + SAP).
- [ ] Step 4: `py -3 -m pytest` verde; commit `Painel: Open Graph com a Visão gerencial`.

### Task 4 (revisor): limpar o histórico e criar `dados`
- [ ] Backup espelho do repo no scratchpad.
- [ ] Revisar e integrar Tasks 1–3; `py -3 -m pytest` verde.
- [ ] Criar `dados` órfão com `cockpit-logistico/data/**` atual (rodar `aplicar_retencao` antes) e enviar.
- [ ] `git filter-repo` em `main` removendo `cockpit-logistico/data/historico*`, `publicado`, `rejeitados`, `entrada` e `data/` da raiz de todo o histórico; push `--force-with-lease`.
- [ ] Disparar a Action (`workflow_dispatch`), conferir `versao.json` publicado com a base de 14/12 e o tamanho do repo.

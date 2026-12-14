# Publicação para o time, autolimpeza do histórico e Open Graph — design (14/12/2026)

## Intenção
O time sobe bases do Acompanhamento Geral com filtros e períodos diferentes (cada pessoa exporta o que quer ver) e
o painel precisa refletir a última base enviada para todos, rápido. O repositório público cresce ~5 MB por base
(529 MB em `data/historico`, 522 MB no GitHub) e precisa se limpar sozinho. O link compartilhado deve mostrar uma
prévia profissional com a tela da Visão gerencial.

## Diagnóstico
- Desde 11/12 17:50 nenhuma base virou o painel publicado: as bases de 14/12 (~6,7 mil linhas contra ~52 mil)
  caíram na trava `sanidade_base` (menos de 50% das linhas da anterior) e ficaram só no histórico.
- O GitHub Pages serve `data/*.json` com `Cache-Control: max-age=600`; `fetch(..., {cache:"no-store"})` não fura o
  CDN, então quem abre o painel pode ver dados de até 10 min atrás, além dos ~2 min da Action.
- O painel aberto não recarrega os dados sozinho quando uma base nova é publicada.

## Objetivos
1. Toda base válida enviada vira o painel publicado, qualquer que seja o tamanho/período (decisão do usuário).
2. Quem está com o painel aberto vê a base nova em ~1 min após a publicação, sem recarregar a página.
3. Histórico com retenção automática e repositório que não volta a crescer sem limite.
4. Open Graph com a imagem da Visão gerencial.

## Não-objetivos
- Intermediário (Cloudflare etc.) ou publicação sem token: mantém o token do GitHub + link da equipe.
- Bottom sheet: descartado pelo usuário.

## Abordagens consideradas (histórico)
1. Só retenção + reescrever o histórico do git uma vez. Simples, mas o git volta a crescer ~40 MB/dia
   (8 bases/dia × ~5 MB) e em ~2 semanas está grande de novo.
2. **Escolhida (decisão minha, autorizada: "faça tudo sozinho"):** dados gerados num branch próprio `dados`,
   que a Action substitui por um único commit a cada execução (sem histórico acumulado), + retenção em
   `regras.json`. `main` fica só com código; o tamanho fica estável.
3. Git LFS / armazenamento externo: cota/limite de banda do LFS e mais um serviço. Descartado.

## Desenho
### A. Publicação
- `sanidade_base`: deixa de bloquear. Toda base válida publica. `meta.base_parcial` e o banner saem; no lugar,
  o selo do WMS (popover) mostra "N linhas · período dd/mm–dd/mm" da base publicada, só informativo.
- Dados buscados com quebra de cache do CDN (`?t=`), com o service worker gravando a chave sem a query.
- Arquivo pequeno `data/versao.json` (processado_em, arquivo, data_extracao) checado a cada 60 s com o painel
  visível (e ao voltar para a aba); mudou → recarrega os dados no lugar e mostra "Painel atualizado: base de hh:mm".
  Não recarrega se houver importação local não publicada.
- O aviso pós-"Publicar" usa o mesmo `versao.json`.
- Mudança de `versao_regras` faz a Action reprocessar e publicar a base mais recente (12:00 de 14/12).

### B. Branch `dados` e retenção
- Branch `dados` guarda `cockpit-logistico/data/{historico,historico_cubagem,historico_sap,publicado,rejeitados}`.
- Upload do navegador: `PUT contents` com `branch: "dados"` em `cockpit-logistico/data/entrada/…`.
- Workflow dispara em push em `dados` (só `data/entrada/**`) e em `main` (código). Faz checkout de `main`,
  traz os dados de `dados`, processa, aplica retenção, e publica `dados` como **um commit órfão** com
  `--force-with-lease` sobre o SHA lido no início; recusado → busca de novo e reprocessa (até 3×).
  Concurrency group mantido.
- Retenção (`regras.json › retencao_historico`): pastas completas das bases dos últimos 7 dias; mais antigas
  são apagadas, mas a linha de KPIs de cada base continua em `historico.json` por 90 dias (a aba Histórico
  não perde a tendência). Mesmo critério para cubagem e SAP (manter as últimas 7 dias).
- "Reprocessar tudo" passa a valer só para as bases retidas.
- Única vez (feito pelo revisor): reescrever `main` sem `cockpit-logistico/data/**` e `data/**` com
  `git filter-repo`, criar `dados` com os dados atuais já com retenção, push forçado com lease.

### C. Open Graph
- `site/og/cockpit-og.jpg` 1200×630 (< 300 KB), print da Visão gerencial do painel publicado (só agregados).
- `og:title`, `og:description`, `og:image` (URL absoluta https://ninowwwup.github.io/cockpit-logistico/og/cockpit-og.jpg),
  `og:image:width/height`, `og:url`, `og:type`, `og:locale=pt_BR`, `twitter:card=summary_large_image`.

## Restrições
- Repositório público: nada de dado pessoal; anonimização igual à atual.
- Pipeline compatível com pandas 2.2.3 (Pyodide). Testes `py -3 -m pytest` em `cockpit-logistico` verdes.

## Fica para o construtor
Nomes internos, formato exato de `versao.json`, onde exatamente no popover mostrar linhas/período, script do
print do Open Graph.

# Cockpit Logístico — Acompanhamento Geral (Senior WMS)

Painel gerencial publicado no GitHub Pages. A cada nova exportação do Senior WMS, o sistema lê a base crua, aplica as regras de tratamento com **pandas** e atualiza todas as visões, incluindo as três dinâmicas (E-commerce, Lojas e Garantia) que hoje são montadas à mão e enviadas no WhatsApp.

**Painel:** https://ninowwwup.github.io/cockpit-logistico/

**Link da diretoria:** https://ninowwwup.github.io/cockpit-logistico/dashboard/ — só as tabelas do Acompanhamento Geral por canal (E-commerce, Lojas e Garantia), **sem os faturados** (descontados sempre, inclusive dos totais), sem plano de ação, abas nem botões. Lê `data/painel_diretoria.json` (somente totais, sem pedidos), gerado pelo `processar.py` junto com `versao.json`, e se atualiza sozinha quando sai base nova.

## Como atualizar o painel

| Jeito | Quando usar |
|---|---|
| **1. Pela própria página** → *Importar base* (menu com uma opção por base: *Acompanhamento Geral (WMS)*, *Cubagem (WMS)*, *ZSD042 (SAP)* e *VL06O (SAP)*) | Ver na hora. Cada opção abre o seletor só com os formatos daquela base (`.csv`, `.xlsx` original do SAP ou `.gz`) e **confere pelas colunas** se o arquivo é mesmo aquela base; se for outra, avisa qual botão usar e não importa. Arrastar o arquivo para a página também funciona: o painel detecta o tipo e pede confirmação. Cada opção mostra quando a base foi extraída pela última vez. O tratamento roda no navegador, com o mesmo código Python. Depois, **Publicar para o time** envia a base ao GitHub (precisa de token, ver abaixo). |
| **2. Pelo site do GitHub** → branch **`dados`**, pasta `cockpit-logistico/data/entrada/` → *Add file › Upload files*; depois edite qualquer coisa em `cockpit-logistico/data/fila/ultimo_envio.json` no `main` (é o que dispara a Action) | Só com arquivo **já sem a coluna Destinatário** (repositório público). Prefira o jeito 1, que remove os nomes automaticamente e faz os dois passos. |
| **3. Local** → `python pipeline/processar.py --arquivo Exportacao_x.csv --build-site _site` | Testes e desenvolvimento. |

O topo da página mostra **há quanto tempo a base foi extraída do WMS** (o número no nome `Exportacao_<número>.csv` é o horário exato da extração):
🟢 até 2 h · 🟡 até 4 h · 🔴 acima disso. A aba do navegador também mostra a cor. Os limites ficam em `config/regras.json`.

## App no celular (PWA)
- Abra o link do painel no celular e instale: no **Android/Chrome**, toque em **Instalar app** (ou menu ⋮ › *Instalar app*); no **iPhone/Safari**, toque em **Compartilhar › Adicionar à Tela de Início**.
- No celular, no tablet e no app instalado o painel é **só de consulta**: os botões de importar e publicar não aparecem. Para forçar os botões, use `?modo=completo` no link; para testar o modo consulta no computador, `?modo=consulta`.
- Sem internet, o app mostra a última base salva no aparelho, com o aviso "Sem conexão".
- Tocar no selo de atualização (topo) busca a base mais nova. Ao voltar para o app depois de 1 minuto, ele atualiza sozinho.
- Nas dinâmicas, **Compartilhar** envia a imagem direto para o WhatsApp pelo menu do celular.
- Os ícones PNG do app são gerados automaticamente na publicação, a partir de `site/icons/*.svg`.

## Base de cubagem (m³ por transportadora)

Segunda exportação do Senior WMS, da tela **Acompanhamento Saída por Nota Fiscal** (CSV com a coluna `Cubagem (m³)`, decimal com vírgula). O time a usa toda manhã para dizer a cada transportadora **quantos m³ coletar** e dimensionar os veículos.

- **Quando importar:** cerca de **1 vez por dia**, de manhã. Ela **não** entra no alarme de atualização (verde/amarelo/vermelho), que vale só para o Acompanhamento Geral, e o painel funciona normalmente sem ela. O topo mostra, em tom neutro, *Cubagem: extraída dd/mm hh:mm*.
- **Como importar:** igual à base principal (*Importar base › Cubagem (WMS)*, arrastar o arquivo, ou `data/entrada/`). O tipo é reconhecido **pela coluna `Cubagem (m³)`**, não pelo nome. No navegador o painel mostra na hora e **Publicar para o time** envia as duas bases (cada uma sem dados pessoais).
- **Onde ver:** aba **Transportadoras › Cubagem por transportadora** (tabela *Transportadora | Pedidos | m³* com *Total Geral*, 3 casas, ordenável, filtro de canal/centro/depósito e de etapa, botão **Copiar tabela** para colar no WhatsApp ou e-mail).
- **Duas visões:** *Cruzado com pedidos em aberto* (padrão) e *Base completa (relatório manual)*, que é a soma direta da coluna do arquivo por transportadora, igual à tabela feita à mão.
- **Transferências:** o card **Volumes das transferências** (aba Transferências, ao lado de *Total na base*) soma a coluna *Vol.* das transferências da lista. Não depende da cubagem.

### Como o cruzamento funciona
1. Nomes de transportadora são normalizados (espaços, maiúsculas e ponto final): `CAXIAS CARGAS AEREAS LTDA.` e `CAXIAS CARGAS AEREAS LTDA` viram uma só.
2. Pedidos **em aberto** da base principal (etapas 1 a 5, sem expedidos e cancelados, sem O PROPRIO) são casados com a cubagem pelo **Pedido de Venda** e, se não achar, pela **Nota Fiscal** (zeros à esquerda são ignorados; pedido de venda vazio, comum em documentos tipo 2, cai na NF). Cada linha da cubagem serve a um único pedido; se o pedido tem várias NFs, somam-se.
3. A transportadora e o canal/etapa vêm da **base principal**; a cubagem só traz o m³. O painel avisa quando alguma divergência de transportadora é encontrada (`cobertura.transportadora_divergente` no `cubagem.json`).
4. **Cobertura:** o painel informa quantos pedidos em aberto ficaram **sem cubagem** (o total em m³ está incompleto) e quantas notas da cubagem não têm pedido em aberto na base principal (já expedidas, canceladas, de outro depósito ou posteriores à base principal). Se a cubagem for muito mais velha que a base principal, aparece um aviso.
5. Quando só a base principal muda, o cruzamento é refeito com a última cubagem guardada; quando só a cubagem muda, com a última base principal.

Parâmetros em `config/regras.json › cubagem` (casas decimais, cobertura mínima, aviso de defasagem, colunas a esvaziar, se a visão completa inclui O PROPRIO).

## Bases do SAP (ZSD042 e VL06O)

Duas exportações do SAP, cruzadas com o WMS pela **Remessa = Pedido de Venda** (zeros à esquerda e espaços são ignorados). Cada uma tem 1 linha por item; o pipeline soma os itens e guarda **1 linha por remessa**.

| Base | O que é | Como é reconhecida |
|---|---|---|
| **ZSD042** | remessas **liberadas** para embarque e **bloqueadas** para faturamento (Tipo de Lista, Bloq.Fat.Fornecimento, Incoterms, Canal distribuição, Centro/Depósito do SAP, transportadora em `Nome.1`) | colunas `Remessa`, `Tipo de Lista` e `Canal distribuição` |
| **VL06O** | remessas de saída com o status da saída de mercadorias (SM): `St.mov.mercadorias` C = Concluído, A = Aberto (não faturado), mais `Data SM` (realizada se C, planejada se A) e o Centro/Depósito da remessa | colunas `Remessa` e `St.mov.mercadorias` |

O tipo vem **das colunas**, nunca do nome do arquivo. Entram o `.csv` (`;`, UTF-8 com BOM, decimal com vírgula) e o `.xlsx` original do SAP, por *Importar base › ZSD042 (SAP)* ou *VL06O (SAP)*, arrastando o arquivo, ou em `data/entrada/`. O horário de extração é o número do nome (`SAP_ZSD042_<epoch ms>.csv`); sem ele vale o horário do processamento. No navegador o `.xlsx` usa o `openpyxl`, carregado sob demanda no Pyodide.

**Fora do alarme de atualização:** como a cubagem, o topo mostra em tom neutro *SAP: ZSD042 extraída dd/mm hh:mm · VL06O extraída dd/mm hh:mm*. Não há verde/amarelo/vermelho para elas.

### Novos status (ZSD042 × WMS)
Aba **SAP** (*Integração SAP*): cards por canal e lista com remessa, situação, canal, centro/depósito do SAP **e** do WMS, data e hora de criação da remessa, idade, transportadora, incoterm e motivo do bloqueio. O **canal** vem do *Canal de distribuição* (24 E-commerce · 40 Lojas · 19 Garantia), não do WMS; o `sap.json › qualidade.divergencia_canal` confere, para as remessas que estão nas duas bases, o canal do WMS (regra do centro) com o do SAP (total, pares WMS → SAP e até 200 exemplos só com remessa, centro/depósito e canais) e `qualidade.vl06o_wms` mostra quantas remessas da VL06O cruzam com o WMS e se o centro bate; o centro do SAP nem sempre é o do WMS (ex.: SAP B125, WMS B124), e a tabela *Centro e depósito: SAP × WMS* mostra os pares.

- **0. Pendente de integração no WMS**: remessa da lista *Liberadas* que **não está** no WMS (nem na base principal, nem nas transferências).
- **Fora do período da base WMS**: remessa liberada criada **antes do início da base do WMS** (a menor *Data referência* do canal da remessa, ver abaixo): não dá para dizer se faltou integrar, então **não conta como pendente**.
- **Bloqueada no SAP**: remessa da lista *Bloqueadas*, com o motivo (*Bloq.Fat.Fornecimento*). Basta um item bloqueado.
- **Integrada no WMS**: liberada e já no WMS (só entra na contagem).

As pendências aparecem também numa linha abaixo de cada dinâmica (Acompanhamento Geral) e no aviso da aba *Pedidos em aberto*. Sem base do WMS para cruzar, nada é apontado como pendente.

### Transferências × VL06O
Aba **Transferências** (transportadora O PROPRIO), cruzada com a VL06O pela remessa:
- colunas **SM (VL06O)** (C → *Concluído*, A → *Aberto (não faturado)*, sem remessa → *Sem VL06O*), **Data SM**, **Saída Mercads.**, **Incoterm** e **Destino (VL06O)**; no lugar de *Destinatário* e *Onda* a lista mostra a **Carga** (vem do WMS);
- cards **Concluídas × Pendentes** (SM C × A, e quantas estão sem VL06O) e **Transferências FOB** (clique: abre a lista só com as FOB, ordenada pela Data SM, e há filtro de Incoterm);
- *Por origem* mostra também o centro/depósito da VL06O de cada remessa (origem → destino);
- **Exportar CSV** leva a lista filtrada inteira (`;`, UTF-8 com BOM, datas dd/mm/aaaa).

Na VL06O o cockpit usa só **`St.mov.mercadorias`** (status) e **`Data SM`** (data da saída de mercadorias): com status **C** (concluído), a *Data SM* vale como **Saída Mercads.** (data efetiva); com **A** (aberto) a *Data SM* é só a data **planejada** e *Saída Mercads.* fica vazia. Não é preciso incluir *Data de criação*, *Data efetiva SM* nem *Incoterms* no layout da VL06O (se vierem, são ignoradas, sem aviso): o **FOB vem do Incoterm da ZSD042, pela Remessa**. A VL06O só cobre a faixa de *Data SM* pedida: transferências fora dela ficam *Sem VL06O*.

### Como atualizar as bases do SAP
As bases ZSD042 e VL06O são extraídas **manualmente** pelo analista, com scripts do SAP GUI, no próprio notebook:

1. Deixe o **SAP aberto e logado**.
2. No cockpit, clique em **Scripts SAP** (cabeçalho) e baixe `Extrair_ZSD042.vbs` e `Extrair_VL06O.vbs` (as instruções estão em `scripts_sap/LEIAME.txt`).
3. Dê **dois cliques** no script e informe as datas; o arquivo é salvo em `Documentos\Cockpit_SAP`.
4. No cockpit, **Importar base › ZSD042 (SAP)** e/ou **VL06O (SAP)** (para ver na hora; se o navegador bloquear o download do `.vbs`, clique em *Manter*/*Manter assim mesmo* na barra de downloads) e **Publicar para o time**.

Uma base SAP sozinha refaz o cruzamento com a última da outra, e uma base nova do WMS refaz o cruzamento com as últimas bases SAP.

Parâmetros em `config/regras.json › sap` (canais, rótulos dos status, margem da cobertura, idade que muda a cor da pendência, colunas a esvaziar).

## Visão gerencial (aba Visão)

Leitura da manhã em três blocos: **KPIs** que pedem ação (em operação, atrasados e em risco, faturado aguardando coleta, faturados e expedidos hoje contra ontem até a mesma hora, % no prazo), **onde está a urgência** e **tendências**.

- **Pedidos em aberto por etapa** tem filtros próprios de **canal** e **centro** (multisseleção; os centros vêm dos dados e respeitam o depósito escolhido no topo). Cada etapa mostra o total e a divisão *atrasado / em risco / no prazo*; a etapa com mais atrasados fica destacada e dá para ordenar por urgência. Clicar numa etapa ou num selo abre *Pedidos em aberto* já filtrado. Fonte: `etapa_prazo` no `dashboard.json` (etapa × canal × centro × depósito × situação do prazo). No topo fica a **etapa 0. Aguardando entrada no WMS**: remessas criadas no SAP que ainda não estão no WMS (pendentes de integração, coloridas pela idade desde a criação, e bloqueadas no SAP), vindas da ZSD042 publicada (`sap.json`); respeita os mesmos filtros de canal e centro (centro do WMS ou, se vazio, o do SAP), não soma no total nem no destaque de atrasados do WMS e, ao clicar, abre na própria linha a lista das remessas (da mais antiga para a mais nova) com atalho para a aba Integração SAP. Sem ZSD042 importada, a linha aparece apagada.
- **Lead time por etapa** pode ser filtrado por **Status WMS** (e pelos filtros de canal, centro e depósito do topo). O painel recalcula mediana e p90 de cada passo (Referência → Onda → Separado → Conferido → Faturado → Expedido) no navegador a partir de `leadtime_status`: um registro por pedido (em aberto ou expedido nos últimos `dias_leadtime` dias), com os tempos de cada passo em minutos. Mediana e p90 não se somam entre grupos, por isso o dado é por pedido. `cockpit.recalcular_leadtime` faz a mesma conta em Python (usada nos testes).
- Bases publicadas antes destes campos continuam abrindo: as etapas são reconstruídas da lista de pedidos e o lead time volta à tabela fixa de expedidos até a próxima base processada.
- **Entrada × separação por hora** (fim de *Tendências*): mapa de calor dia da semana (Seg–Dom) × hora (0–23) com a **média** de pedidos que entraram (`Cadastrada em`, porque o `Emitido em` do E-commerce não tem hora) e de separações concluídas (`Separado em`) nas últimas `heatmap_semanas` (4) semanas completas da base, sem o dia da extração. Botões *Entrada / Separação / Saldo* (entrada − separação: laranja = a fila cresce, azul = separou mais), legenda de escala e valor de cada célula no `title`. Respeita os filtros do topo. Fonte: `entrada_separacao` no `dashboard.json` (contagens por canal/centro/depósito × dia × hora e quantas vezes cada dia da semana aparece na janela).

## Novas visões de prazo (Transportadoras, Integração SAP, Transferências)

- **Prazo de coleta por transportadora** (aba *Transportadoras › Desempenho*): `Faturado em → Expedido em`. Para os expedidos da base, quantidade, mediana e p90; para os faturados ainda sem expedição, quantidade, idade mediana e maior espera até a extração e quantos passam de `coleta_alvo_horas` (24 h). Da pior para a melhor (mais pedidos acima do alvo, depois maior p90), com barras e tabela; respeita canal/centro/depósito do topo. O PROPRIO fica de fora (está em *Transferências*). Fonte: `coleta` no `dashboard.json` (minutos arredondados a 5 min por canal/centro/depósito/transportadora, sem identificar o pedido); `cockpit.resumir_coleta` faz a mesma conta.
- **Regras de tratamento e cruzamento das bases** (aba *Qualidade & histórico*): blocos recolhíveis gerados de `regras.json` e das contagens de qualidade (nada fixo no código): base WMS (centro/depósito/tipo, regra do canal, exclusões, duplicados, status WMS → Cockpit, data de referência e prazos, anonimização), ZSD042 ↔ WMS (chave, canal, situações, divergência de canal), VL06O ↔ WMS (St.mov.mercadorias, Data SM, transferências, FOB, centro) e cubagem ↔ WMS (pedido → NF), com a versão das regras e a data do processamento.
- **Tempo de integração SAP → WMS por canal** (aba *Integração SAP*): horas da criação da remessa na ZSD042 (data + hora) ao `Cadastrada em` do pedido no WMS, só para remessas nas duas bases. Por canal e centro do SAP: remessas, mediana, p90 e % acima de `sap.integracao_alvo_horas` (4 h). Tempos negativos ficam fora e são contados como **inconsistentes** (aba *Qualidade*). Cobre só a janela da extração da ZSD042. Fonte: `zsd042.integracao` no `sap.json`.
- **Transferências: planejado × realizado** (aba *Transferências*): remessas da VL06O por dia da `Data SM` (planejada) — concluídas (C), abertas (A) e **atrasadas** (Data SM antes do dia da extração da VL06O e ainda A) — em barras empilhadas, e tabela por centro da VL06O (o destino de *Por origem*) com **% de aderência** = concluídas ÷ remessas com Data SM até hoje. Botão para ver toda a VL06O ou só as transferências do WMS (O PROPRIO). Fonte: `vl06o_plano` no `sap.json`. Como a VL06O é extraída por uma faixa de *Data SM* que costuma começar no dia da extração, quase não aparecem atrasadas: para medi-las, extraia a VL06O incluindo dias anteriores.

## Navegantes (CD B127)

Aba própria, com motor separado em `navegantes/` (regras em `navegantes/regras.json`): mudar algo lá não reprocessa Minas Gerais, e uma falha em um lado não impede o outro de publicar.

- **Bases:** `ZSD042` (foto das remessas ainda não faturadas: a mais recente substitui) e `ZSD039` (notas emitidas, acumuladas por remessa). Só aceitam o centro B127; a importação de Minas Gerais recusa ZSD042/ZSD039 só de Navegantes.
- **Status:** *Em Operação* (na ZSD042, sem nota), *Aguardando Lestra* (nota sem nº da DT) e *Faturado* (com DT). A nota vence a foto. Remessa que sumiu da ZSD042 sem nota fica *em transição* (fora dos totais, por até 7 dias). `O PROPRIO` (transferência) fica fora dos totais.
- **Arquivos:** entrada em `data/navegantes/entrada/NVT_ZSD0xx_<epoch ms>.csv.gz`, disparo por `data/fila/ultimo_envio_navegantes.json`; publica `navegantes.json`, `painel_navegantes.json` (gerência, faturado dos últimos 7 dias), `versao_navegantes.json` e o estado `navegantes_*.csv.gz`.
- **Retenção:** bases cruas 7 dias; notas com lestra 90 dias pela emissão; sem lestra não expiram.
- **Privacidade:** lista branca por base; cliente, cidade, nota fiscal e documentos não são guardados (remessa, valor e nº da DT ficam).

## Regras de tratamento (`config/regras.json`)

1. Remove a transportadora **O PROPRIO** (transferências entre filiais).
2. Separa **centro** e **depósito** de `Classificação Tipo Pedido` (`B124_B110 - MIDEA` → centro B124, depósito B110).
3. Exceção que vale antes de tudo (`depositos_canal_fixo`): depósito **B416** (Blue Service) é sempre **Garantia**, mesmo nos centros de Lojas B158/B159. Fora isso, define o canal pelo **centro** (`centros_por_canal`): **E-commerce** B123/B124 · **Lojas** B158/B159 · **Garantia** B179/B180. Só se o centro não estiver na regra vale o depósito (`canais`): E-commerce B110/B149 · Lojas B114/B130 · Garantia B412/B413/B416. O depósito B137 (rejeitados/avaria) atende qualquer canal e não define canal sozinho. Sem centro nem depósito na regra, o pedido sai do escopo (contado por `centro_depósito` no painel de qualidade). A qualidade registra `canal_origem` (centro/depósito) e `canal_por_deposito_divergente` (pedidos em que o depósito indicaria outro canal). O depósito continua como filtro.
4. Converte o status do WMS no status do cockpit (1. Importado/Gerar Onda … 7. Cancelado).
5. Deriva a coluna **Data referência** por canal (`data_referencia_por_canal`): **E-commerce = `Emitido em`** (só a data; idade e prazo contam de **00:00** daquele dia) · **Lojas e Garantia = `Cadastrada em`** (data e hora). Se um pedido de E-commerce vem sem `Emitido em`, usa `Cadastrada em`, e a quantidade aparece no painel de **Qualidade**. Ela é a data inicial de tudo: dinâmica *Acompanhamento Geral* (pedidos de venda por data de referência × status 1 a 5, sem expedidos e cancelados), idade/aging, prazo e % no prazo, lead time (*Referência → Onda*, *Total*), comparativo entre bases e a janela de cobertura do SAP (por canal). Os eventos *Cadastrados* (séries e ritmo por hora) seguem a hora real de `Cadastrada em`.

Ao alterar as regras, o GitHub reprocessa sozinho a última base crua com as regras novas.

## Onde ficam os dados
- **`main` só tem código** (site, pipeline, regras, testes). Tudo que o pipeline gera — `data/historico*/`, `data/publicado/`, `data/rejeitados/` — vive no branch **`dados`**, que a Action **substitui por um único commit** a cada execução (sem histórico acumulado): o repositório não cresce a cada base. Em `main` essas pastas estão no `.gitignore`.
- **Envio de base**: *Publicar para o time* grava cada base (já sem dados pessoais) em `cockpit-logistico/data/entrada/` **no branch `dados`** e, por último, o marcador `cockpit-logistico/data/fila/ultimo_envio.json` (data/hora e nomes enviados) **em `main`**. É o push desse marcador que dispara a Action, sempre no contexto de `main` (o ambiente *github-pages* só aceita publicar a partir de `main`; o branch `dados` não tem workflow). Se dois envios disputam o marcador (409/422), o painel busca de novo e tenta até 3×. O marcador fica em `main` (é minúsculo). Push de código em `main` também dispara.
- **A Action**: faz checkout de `main`, traz `cockpit-logistico/data` da ponta de `dados`, roda os testes, processa, aplica a retenção, publica o site e grava o novo `dados` com `git push --force-with-lease` sobre o commit que leu. Se alguém enviou outra base nesse meio tempo o push é recusado: a Action busca de novo, refaz e tenta outra vez (até 3×), então nenhum envio se perde. Sem o branch `dados` (primeira vez), começa do que houver em `main`.
- **Transição (painel antigo em cache)**: um painel ainda com o código anterior grava em `data/entrada/` **na raiz de `main`**. A Action continua disparando nesse caminho, processa esses arquivos junto e, depois de gravar `dados`, tira-os de `main` num commit pequeno (push normal, refeito em cima da ponta nova se `main` andou). Pode sair quando ninguém mais usar a versão antiga.
- **Retenção automática** (`regras.json › retencao_historico`): as pastas completas das bases (crua, tratada, visões) ficam **7 dias** (`dias_bases_completas`); a linha de KPIs de cada base fica no índice `publicado/historico.json` (aba *Histórico*) por **90 dias** (`dias_indice_kpis`), mesmo depois que a pasta saiu. Vale igual para cubagem e SAP. A base publicada e a última de cada tipo (WMS, cubagem, ZSD042, VL06O) nunca são apagadas, para o cruzamento não sumir. *Reprocessar tudo* refaz só as bases retidas e mantém as linhas de KPIs das que já saíram.
- **Rodar local com os dados**: `git fetch origin dados && git archive origin/dados cockpit-logistico/data | tar -x` (na raiz do repositório).

## O que fica guardado

```
data/historico/AAAA-MM-DD/HHMM__Exportacao_xxx/
    bruta.csv.gz      base crua: todas as colunas e valores do WMS, só com Destinatário em branco
    tratada.csv.gz    base tratada (sem a coluna Destinatário)
    dashboard.json    visões calculadas daquela extração
data/publicado/       o que o site mostra (última extração + índice do histórico)

data/historico_cubagem/AAAA-MM-DD/HHMM__Exportacao_xxx/
    bruta.csv.gz      base crua da cubagem, sem destinatário, CPF/CNPJ, entrega e motorista
    tratada.csv.gz    pedido, NF, transportadora, m³ e status da NF
    meta.json         arquivo, extração e qualidade
data/publicado/cubagem.json   cubagem cruzada com a última base principal (o que o site mostra)

data/historico_sap/AAAA-MM-DD/HHMM__<arquivo>/
    bruta.csv.gz      base crua do SAP, sem nome do cliente, preço, recebedor e usuário
    tratada.csv.gz    1 linha por remessa
    meta.json         tipo (zsd042 ou vl06o), arquivo, extração e qualidade
data/publicado/sap.json       ZSD042 e VL06O cruzadas com a última base principal (o que o site mostra)
```

### Publicar para o time e configurar um notebook
Depois de **Publicar para o time** a página mostra *Publicado para todos ✓ — o painel do time atualiza em ~2 min* e acompanha (a cada 15 s, por até 10 min) o `data/*.json` publicado; quando a base nova aparece lá, o aviso vira *Painel do time atualizado ✓*. Se não aparecer em 10 min, o aviso manda conferir a aba *Actions* do GitHub.

#### Configurar um notebook do time
1. **Quem administra** cria o token: GitHub › Settings › Developer settings › **Fine-grained tokens** › *Generate new token*.
   - Repository access: **Only select repositories** → só este repositório
   - Permissions: **Contents → Read and write** (nada mais)
   - **Expiration:** defina um prazo (ex.: 90 dias) e anote a data para renovar.
2. No computador do administrador, abra *Publicar para o time › colar token manualmente* uma vez (ou use um notebook já configurado).
3. Com o notebook configurado, *Publicar para o time › **Gerar link da equipe*** monta o link `https://…/#equipe=…` e o copia. **Envie só no grupo interno do time: quem tiver este link consegue publicar no cockpit.**
4. Em cada notebook novo, basta **abrir o link da equipe uma vez**. A página valida o token no GitHub, guarda token e repositório **só no navegador** (`localStorage`), apaga o `#equipe=…` da barra de endereço na hora e mostra *Este notebook está configurado para publicar para o time ✓*. O link vai no fragmento (`#`), que o navegador **nunca envia** a servidor algum. Link inválido ou vencido: *Link da equipe inválido ou expirado — peça um novo link*.
5. **Remover:** *Publicar para o time › Remover configuração deste notebook* apaga o token daquele navegador.
6. **Revogar ou trocar o token (rotação):** gere um **novo token** (passo 1), gere um **novo link da equipe** e envie ao time; depois **revogue o token antigo** no GitHub. O link antigo deixa de funcionar na hora (a validação falha) e quem já abriu precisa abrir o link novo.

Sem configuração, o botão *Enviar base* avisa *Abra o link da equipe uma vez neste notebook (peça no grupo do time)*; o plano B é *colar token manualmente*. O botão *Extração SAP* usa o mesmo token e repositório.

## Privacidade (repositório público)
- **Lista branca, não lista negra.** Do que é enviado e guardado no repositório (base crua do WMS, cubagem, ZSD042 e VL06O) só sobram as colunas que o pipeline realmente usa, em `colunas_publicaveis` (`config/regras.json`). Qualquer outra coluna, inclusive uma nova que o WMS/SAP passe a exportar (valor da NF, cidade/UF, observação, usuários, CNPJ, nome do cliente, preço...), é **descartada**. Para o Cockpit passar a usar uma coluna nova, ela precisa entrar nessa lista.
- **Uma única anonimização** (`cockpit.anonimizar`), com os mesmos argumentos no navegador (*Publicar para o time*) e no pipeline. Não há chave para desligá-la.
- **Nome de cliente nunca vai para o GitHub.** Na base crua do WMS o `Destinatário` vira o marcador `(CLIENTE)` (`privacidade.marcador_cliente`); só o destinatário interno (`destinatarios_internos`) de uma transferência (transportadora em `transportadoras_excluidas`) é mantido. Lista de internos vazia = ninguém é interno. Como o marcador conta como cliente de fora ("Retirada pelo cliente"), reprocessar a crua anonimizada dá o mesmo resultado que a original.
- Na **cubagem** ficam só Pedido de Venda, Nota Fiscal, Carga, Cubagem (m³), Transportadora, Status da Nota Fiscal e Cadastrada em. Nas bases do **SAP** (ZSD042 / VL06O) ficam só as colunas da lista (Remessa, tipo de lista, datas, canal, quantidade, centro, depósito, transportadora `Nome.1`, incoterm...).
- **Arquivo que não passa no tratamento** não trava o pipeline: é apagado da entrada (a crua tem dados pessoais e não pode ser commitada) e só o nome e o motivo vão para `data/rejeitados/log.json`. O painel mostra *N arquivo(s) rejeitado(s): motivo*.
- **Toda base publicada vira o painel**: não há trava de tamanho. O período e o número de linhas dependem do filtro da exportação (cada time exporta um recorte), então uma base menor que a anterior também publica. O painel mostra, no selo do WMS, *N linhas · período dd/mm–dd/mm*. Junto com o `dashboard.json` o pipeline grava `data/publicado/versao.json` (`processado_em`, `data_extracao`, `arquivo`, `linhas`, `periodo`): o painel o consulta a cada 60 s (com `?t=` para furar o cache de 10 min do CDN do GitHub Pages) e recarrega sozinho quando há base nova.
- **Reprocessamento automático**: o workflow reprocessa o histórico quando `versao_regras`, `config/regras.json` ou `pipeline/*.py` mudam em relação ao `meta.hash_pipeline` registrado no painel publicado (e não pelo diff do último commit). Os testes rodam antes de processar e publicar.
- **`setup/publicar.yml`** (variante para repositório só do projeto) é gerado de `.github/workflows/publicar.yml` por `setup/gerar_publicar.py`; um teste confere. Edite só o workflow principal. Essa variante **não tem suporte a envio de base pelo painel** (o painel grava nos caminhos do monorepo, `cockpit-logistico/data/...`); fica só como referência.
- **Versões**: `requirements.txt` segue o Pyodide do painel (v0.27.2: pandas 2.2.3, numpy 2.0.2). Ao trocar o Pyodide em `site/assets/worker.js`, atualize as duas linhas.
- **Painel**: CSP restritiva no `index.html`; o link da equipe só vale para o repositório do próprio site; CSV exportado neutraliza fórmulas (`=`, `+`, `-`, `@`); a versão do service worker vem de um hash do código, então publicar dados não pede "Nova versão".
- O site e o repositório mostram números de pedido, NF, onda, carga e transportadora. Para não publicar a lista de pedidos, use `privacidade.publicar_lista_pedidos_abertos: false`.
- A importação local (sem publicar) acontece só no navegador de quem importou; nada sai do computador.

## Estrutura
```
config/regras.json          parâmetros de negócio
pipeline/cockpit.py         tratamento (o mesmo arquivo roda no Actions e no navegador via Pyodide)
pipeline/processar.py       linha de comando: processa data/entrada (Acompanhamento Geral, cubagem e SAP), salva histórico, monta o site
pipeline/icones.py          gera os ícones PNG do app a partir dos SVG
site/                       página, PWA (manifest + service worker) e ícones
.github/workflows/          automação de processamento e publicação (na raiz do repositório)
```

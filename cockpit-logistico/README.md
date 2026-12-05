# Cockpit Logístico — Acompanhamento Geral (Senior WMS)

Painel gerencial publicado no GitHub Pages. A cada nova exportação do Senior WMS, o sistema lê a base crua, aplica as regras de tratamento com **pandas** e atualiza todas as visões, incluindo as três dinâmicas (E-commerce, Lojas e Garantia) que hoje são montadas à mão e enviadas no WhatsApp.

**Painel:** https://ninowwwup.github.io/cockpit-logistico/

## Como atualizar o painel

| Jeito | Quando usar |
|---|---|
| **1. Pela própria página** → *Importar base* (ou arrastar o arquivo) | Ver na hora. O tratamento roda no navegador, com o mesmo código Python. Depois, **Publicar para o time** envia a base ao GitHub (precisa de token, ver abaixo). |
| **2. Pelo site do GitHub** → pasta `data/entrada/` → *Add file › Upload files* | Só com arquivo **já sem a coluna Destinatário** (repositório público: tudo que entra fica no histórico do git). Prefira o jeito 1, que remove os nomes automaticamente. |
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
- **Como importar:** igual à base principal (*Importar base* ou arrastar o arquivo, ou `data/entrada/`). O tipo é reconhecido **pela coluna `Cubagem (m³)`**, não pelo nome. No navegador o painel mostra na hora e **Publicar para o time** envia as duas bases (cada uma sem dados pessoais).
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
| **VL06O** | remessas de saída com o status da saída de mercadorias (SM): `St.mov.mercadorias` C = Concluído, A = Aberto (não faturado), mais `Data SM` (planejada) e o Centro/Depósito da remessa | colunas `Remessa` e `St.mov.mercadorias` |

O tipo vem **das colunas**, nunca do nome do arquivo. Entram o `.csv` do robô (`;`, UTF-8 com BOM, decimal com vírgula) e o `.xlsx` original do SAP, por *Importar base* ou arrastando o arquivo, ou em `data/entrada/`. O horário de extração é o número do nome (`SAP_ZSD042_<epoch ms>.csv`); sem ele vale o horário do processamento. No navegador o `.xlsx` usa o `openpyxl`, carregado sob demanda no Pyodide.

**Fora do alarme de atualização:** como a cubagem, o topo mostra em tom neutro *SAP: ZSD042 extraída dd/mm hh:mm · VL06O extraída dd/mm hh:mm*. Não há verde/amarelo/vermelho para elas.

### Novos status (ZSD042 × WMS)
Aba **SAP** (*Integração SAP*): cards por canal e lista com remessa, situação, canal, centro/depósito do SAP **e** do WMS, data e hora de criação, idade, transportadora, incoterm e motivo do bloqueio. O **canal** vem do *Canal de distribuição* (24 E-commerce · 40 Lojas · 19 Garantia), não do depósito do WMS; o centro do SAP nem sempre é o do WMS (ex.: SAP B125, WMS B124), e a tabela *Centro e depósito: SAP × WMS* mostra os pares.

- **0. Pendente de integração no WMS**: remessa da lista *Liberadas* que **não está** no WMS (nem na base principal, nem nas transferências).
- **Fora do período da base WMS**: remessa liberada criada **antes do início da base do WMS** (a menor *Cadastrada em*): não dá para dizer se faltou integrar, então **não conta como pendente**.
- **Bloqueada no SAP**: remessa da lista *Bloqueadas*, com o motivo (*Bloq.Fat.Fornecimento*). Basta um item bloqueado.
- **Integrada no WMS**: liberada e já no WMS (só entra na contagem).

As pendências aparecem também numa linha abaixo de cada dinâmica (Acompanhamento Geral) e no aviso da aba *Pedidos em aberto*. Sem base do WMS para cruzar, nada é apontado como pendente.

### Transferências × VL06O
Aba **Transferências** (transportadora O PROPRIO), cruzada com a VL06O pela remessa:
- colunas **SM (VL06O)** (C → *Concluído*, A → *Aberto (não faturado)*, sem remessa → *Sem VL06O*), **Data SM** (planejada), **Saída Mercads.**, **Remessa criada**, **Incoterm** e **Destino (VL06O)**; no lugar de *Destinatário* e *Onda* a lista mostra a **Carga** (vem do WMS);
- cards **Concluídas × Pendentes** (SM C × A, e quantas estão sem VL06O) e **Transferências FOB** (clique: abre a lista só com as FOB, ordenada pela data de criação, e há filtro de Incoterm);
- *Por origem* mostra também o centro/depósito da VL06O de cada remessa (origem → destino);
- **Exportar CSV** leva a lista filtrada inteira (`;`, UTF-8 com BOM, datas dd/mm/aaaa).

O layout atual da VL06O **ainda não traz** *Data de criação*, *Data efetiva SM* nem *Incoterms*. O código usa essas colunas **se existirem** (`Data efetiva SM`/`Saída merc.`, `Data de criação`/`Criado em`, `Incoterms`); enquanto faltam, *Saída Mercads.* fica vazia (com a explicação no cabeçalho), a data de criação vem da ZSD042 e o **FOB vem do Incoterm da ZSD042, pela Remessa**. A VL06O só cobre a faixa de *Data SM* pedida: transferências fora dela ficam *Sem VL06O*.

### Pedir a extração pelo painel (cockpit → robô)
Botão **Extração SAP** (junto de Importar base, só no computador): escolha **De/Até** da ZSD042 (data de criação; padrão: últimos 7 dias até hoje) e da VL06O (data planejada da SM; padrão: de hoje a hoje + 7 dias) e clique em **Solicitar extração**. Os últimos intervalos ficam lembrados no navegador. O painel usa o mesmo token do *Publicar para o time* e grava:

```
cockpit-logistico/data/solicitacoes/extracao_sap.json          pedido (painel → robô)
cockpit-logistico/data/solicitacoes/extracao_sap_status.json   resposta (robô → painel)
```
```json
{"id": "2026-12-05T10:15:00Z-ab12", "solicitado_em": "2026-12-05T10:15:00Z", "solicitado_por": "<login>",
 "transacoes": {"ZSD042": {"de": "2026-12-01", "ate": "2026-12-05"}, "VL06O": {"de": "2026-12-05", "ate": "2026-12-12"}}}
```
Uma transação pode faltar (só a outra é extraída). O robô responde no status com `estado` (`recebido` → `extraindo` → `enviando` → `concluido` ou `erro`), `mensagem`, `robo_visto_em` (sinal de vida) e o andamento de cada transação. O painel consulta o status a cada ~20 s enquanto o pedido está pendente (para depois de 30 min) e mostra *Solicitado → Extraindo → Concluído/Erro* e **"robô visto há…"**, com aviso se passar de 2 h.

Quando termina, o robô envia `SAP_ZSD042_<epoch ms>.csv` e `SAP_VL06O_<epoch ms>.csv` para `data/entrada/` (já sem cliente, preço, recebedor e usuário; o pipeline anonimiza de novo). **Só `data/entrada/` dispara o processamento**: `data/solicitacoes/**` não está nos `paths` do workflow, para que pedido e status não republiquem o painel. Chegando só uma base SAP, o cruzamento é refeito com a última da outra, e uma base nova do WMS refaz o cruzamento com as últimas bases SAP.

Parâmetros em `config/regras.json › sap` (canais, rótulos dos status, margem da cobertura, idade que muda a cor da pendência, intervalos padrão e tempos de consulta, colunas a esvaziar).

## Regras de tratamento (`config/regras.json`)

1. Remove a transportadora **O PROPRIO** (transferências entre filiais).
2. Separa **centro** e **depósito** de `Classificação Tipo Pedido` (`B124_B110 - MIDEA` → centro B124, depósito B110).
3. Define o canal pelo depósito: **E-commerce** B110/B149 · **Lojas** B114/B130 · **Garantia** B412/B413/B416. Qualquer outro depósito é removido (e aparece no painel de qualidade).
4. Converte o status do WMS no status do cockpit (1. Importado/Gerar Onda … 7. Cancelado).
5. A dinâmica *Acompanhamento Geral* conta pedidos de venda por **data de cadastro** × status 1 a 5 (sem expedidos e cancelados).

Ao alterar as regras, o GitHub reprocessa sozinho a última base crua com as regras novas.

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
data/solicitacoes/            pedido de extração do painel e status do robô (não dispara o workflow)
```

### Token para o botão "Publicar para o time"
GitHub › Settings › Developer settings › **Fine-grained tokens** › *Generate new token*
- Repository access: **Only select repositories** → este repositório
- Permissions: **Contents → Read and write**

O token fica salvo só no navegador de quem publica.

## Privacidade (repositório público)
- **Nome de cliente nunca vai para o GitHub.** O botão *Publicar para o time* esvazia a coluna `Destinatário` no próprio navegador antes de enviar, e o processamento faz o mesmo por segurança (`privacidade.anonimizar_destinatario_na_bruta`).
- Na **cubagem**, `Destinatário`, `CNPJ/CPF do Destinatário`, `CNPJ da Entrega`, `Entrega` e `Motorista` são esvaziados no navegador e de novo no processamento (`privacidade.anonimizar_cubagem_na_bruta` e `cubagem.colunas_a_esvaziar`); a base tratada da cubagem nunca leva essas colunas.
- Nas bases do **SAP**, `Nome` (cliente), `Preço crédito`, `Recebedor mercadoria`, `Nome recebedor merc.` e `Criado por` são esvaziados no navegador e de novo no processamento (`privacidade.anonimizar_sap_na_bruta` e `sap.colunas_a_esvaziar`); a base tratada e o `sap.json` nunca os levam. A transportadora (`Nome.1`) fica.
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

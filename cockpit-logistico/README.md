# Cockpit Logístico — Acompanhamento Geral (Senior WMS)

Painel gerencial publicado no GitHub Pages. A cada nova exportação do Senior WMS, o sistema lê a base crua, aplica as regras de tratamento com **pandas** e atualiza todas as visões, incluindo as três dinâmicas (E-commerce, Lojas e Garantia) que hoje são montadas à mão e enviadas no WhatsApp.

**Painel:** https://ninowwwup.github.io/cockpit-logistico/

## Como atualizar o painel

| Jeito | Quando usar |
|---|---|
| **1. Pela própria página** → *Importar base* (ou arrastar o arquivo) | Ver na hora. Aceita, em qualquer notebook, o **Acompanhamento Geral**, a **cubagem**, a **ZSD042** e a **VL06O** (`.csv` do robô ou `.xlsx` original do SAP), reconhecidos pelas colunas. **Se o robô do SAP não funcionar, exporte manualmente no SAP e use Importar base.** O tratamento roda no navegador, com o mesmo código Python. Depois, **Publicar para o time** envia a base ao GitHub (precisa de token, ver abaixo). |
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
| **VL06O** | remessas de saída com o status da saída de mercadorias (SM): `St.mov.mercadorias` C = Concluído, A = Aberto (não faturado), mais `Data SM` (realizada se C, planejada se A) e o Centro/Depósito da remessa | colunas `Remessa` e `St.mov.mercadorias` |

O tipo vem **das colunas**, nunca do nome do arquivo. Entram o `.csv` do robô (`;`, UTF-8 com BOM, decimal com vírgula) e o `.xlsx` original do SAP, por *Importar base* ou arrastando o arquivo, ou em `data/entrada/`. O horário de extração é o número do nome (`SAP_ZSD042_<epoch ms>.csv`); sem ele vale o horário do processamento. No navegador o `.xlsx` usa o `openpyxl`, carregado sob demanda no Pyodide.

**Fora do alarme de atualização:** como a cubagem, o topo mostra em tom neutro *SAP: ZSD042 extraída dd/mm hh:mm · VL06O extraída dd/mm hh:mm*. Não há verde/amarelo/vermelho para elas.

### Novos status (ZSD042 × WMS)
Aba **SAP** (*Integração SAP*): cards por canal e lista com remessa, situação, canal, centro/depósito do SAP **e** do WMS, data e hora de criação da remessa, idade, transportadora, incoterm e motivo do bloqueio. O **canal** vem do *Canal de distribuição* (24 E-commerce · 40 Lojas · 19 Garantia), não do depósito do WMS; o centro do SAP nem sempre é o do WMS (ex.: SAP B125, WMS B124), e a tabela *Centro e depósito: SAP × WMS* mostra os pares.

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

## Visão gerencial (aba Visão)

Leitura da manhã em três blocos: **KPIs** que pedem ação (em operação, atrasados e em risco, faturado aguardando coleta, faturados e expedidos hoje contra ontem até a mesma hora, % no prazo), **onde está a urgência** e **tendências**.

- **Pedidos em aberto por etapa** tem filtros próprios de **canal** e **centro** (multisseleção; os centros vêm dos dados e respeitam o depósito escolhido no topo). Cada etapa mostra o total e a divisão *atrasado / em risco / no prazo*; a etapa com mais atrasados fica destacada e dá para ordenar por urgência. Clicar numa etapa ou num selo abre *Pedidos em aberto* já filtrado. Fonte: `etapa_prazo` no `dashboard.json` (etapa × canal × centro × depósito × situação do prazo).
- **Lead time por etapa** pode ser filtrado por **Status WMS** (e pelos filtros de canal, centro e depósito do topo). O painel recalcula mediana e p90 de cada passo (Referência → Onda → Separado → Conferido → Faturado → Expedido) no navegador a partir de `leadtime_status`: um registro por pedido (em aberto ou expedido nos últimos `dias_leadtime` dias), com os tempos de cada passo em minutos. Mediana e p90 não se somam entre grupos, por isso o dado é por pedido. `cockpit.recalcular_leadtime` faz a mesma conta em Python (usada nos testes).
- Bases publicadas antes destes campos continuam abrindo: as etapas são reconstruídas da lista de pedidos e o lead time volta à tabela fixa de expedidos até a próxima base processada.

## Regras de tratamento (`config/regras.json`)

1. Remove a transportadora **O PROPRIO** (transferências entre filiais).
2. Separa **centro** e **depósito** de `Classificação Tipo Pedido` (`B124_B110 - MIDEA` → centro B124, depósito B110).
3. Define o canal pelo depósito: **E-commerce** B110/B149 · **Lojas** B114/B130 · **Garantia** B412/B413/B416. Qualquer outro depósito é removido (e aparece no painel de qualidade).
4. Converte o status do WMS no status do cockpit (1. Importado/Gerar Onda … 7. Cancelado).
5. Deriva a coluna **Data referência** por canal (`data_referencia_por_canal`): **E-commerce = `Emitido em`** (só a data; idade e prazo contam de **00:00** daquele dia) · **Lojas e Garantia = `Cadastrada em`** (data e hora). Se um pedido de E-commerce vem sem `Emitido em`, usa `Cadastrada em`, e a quantidade aparece no painel de **Qualidade**. Ela é a data inicial de tudo: dinâmica *Acompanhamento Geral* (pedidos de venda por data de referência × status 1 a 5, sem expedidos e cancelados), idade/aging, prazo e % no prazo, lead time (*Referência → Onda*, *Total*), comparativo entre bases e a janela de cobertura do SAP (por canal). Os eventos *Cadastrados* (séries e ritmo por hora) seguem a hora real de `Cadastrada em`.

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
- Na **cubagem** ficam só Pedido de Venda, Nota Fiscal, Carga, Cubagem (m³), Transportadora, Status da Nota Fiscal e Cadastrada em. Nas bases do **SAP** (ZSD042 / VL06O) ficam só as colunas da lista (Remessa, tipo de lista, datas, canal, quantidade, centro, depósito, transportadora `Nome.1`, incoterm...). O robô SAP também descarta as demais na origem (`robo/parse_sap.py › MANTER`, conferido por teste contra o `regras.json`).
- **Arquivo que não passa no tratamento** não trava o pipeline: é apagado da entrada (a crua tem dados pessoais e não pode ser commitada) e só o nome e o motivo vão para `data/rejeitados/log.json`. O painel mostra *N arquivo(s) rejeitado(s): motivo*.
- **Base parcial**: se a base principal nova tem menos de `sanidade_base.minimo_pct_linhas_anterior` das linhas da anterior (ou a janela de datas começa mais de `max_atraso_inicio_horas` depois), ela fica no histórico mas **não substitui o painel**, que mostra *Base parcial recebida às hh:mm (N linhas) — mantida a base anterior*. A próxima base normal volta ao normal; `--aceitar-base-parcial` força a publicação.
- **Reprocessamento automático**: o workflow reprocessa o histórico quando `versao_regras`, `config/regras.json` ou `pipeline/*.py` mudam em relação ao `meta.hash_pipeline` registrado no painel publicado (e não pelo diff do último commit). Os testes rodam antes de processar e publicar.
- **`setup/publicar.yml`** (variante para repositório só do projeto) é gerado de `.github/workflows/publicar.yml` por `setup/gerar_publicar.py`; um teste confere. Edite só o workflow principal.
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

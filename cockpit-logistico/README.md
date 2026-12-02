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
```

### Token para o botão "Publicar para o time"
GitHub › Settings › Developer settings › **Fine-grained tokens** › *Generate new token*
- Repository access: **Only select repositories** → este repositório
- Permissions: **Contents → Read and write**

O token fica salvo só no navegador de quem publica.

## Privacidade (repositório público)
- **Nome de cliente nunca vai para o GitHub.** O botão *Publicar para o time* esvazia a coluna `Destinatário` no próprio navegador antes de enviar, e o processamento faz o mesmo por segurança (`privacidade.anonimizar_destinatario_na_bruta`).
- Na **cubagem**, `Destinatário`, `CNPJ/CPF do Destinatário`, `CNPJ da Entrega`, `Entrega` e `Motorista` são esvaziados no navegador e de novo no processamento (`privacidade.anonimizar_cubagem_na_bruta` e `cubagem.colunas_a_esvaziar`); a base tratada da cubagem nunca leva essas colunas.
- O site e o repositório mostram números de pedido, NF, onda, carga e transportadora. Para não publicar a lista de pedidos, use `privacidade.publicar_lista_pedidos_abertos: false`.
- A importação local (sem publicar) acontece só no navegador de quem importou; nada sai do computador.

## Estrutura
```
config/regras.json          parâmetros de negócio
pipeline/cockpit.py         tratamento (o mesmo arquivo roda no Actions e no navegador via Pyodide)
pipeline/processar.py       linha de comando: processa data/entrada (Acompanhamento Geral e cubagem), salva histórico, monta o site
pipeline/icones.py          gera os ícones PNG do app a partir dos SVG
site/                       página, PWA (manifest + service worker) e ícones
.github/workflows/          automação de processamento e publicação (na raiz do repositório)
```

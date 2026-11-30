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
```

### Token para o botão "Publicar para o time"
GitHub › Settings › Developer settings › **Fine-grained tokens** › *Generate new token*
- Repository access: **Only select repositories** → este repositório
- Permissions: **Contents → Read and write**

O token fica salvo só no navegador de quem publica.

## Privacidade (repositório público)
- **Nome de cliente nunca vai para o GitHub.** O botão *Publicar para o time* esvazia a coluna `Destinatário` no próprio navegador antes de enviar, e o processamento faz o mesmo por segurança (`privacidade.anonimizar_destinatario_na_bruta`).
- O site e o repositório mostram números de pedido, NF, onda, carga e transportadora. Para não publicar a lista de pedidos, use `privacidade.publicar_lista_pedidos_abertos: false`.
- A importação local (sem publicar) acontece só no navegador de quem importou; nada sai do computador.

## Estrutura
```
config/regras.json          parâmetros de negócio
pipeline/cockpit.py         tratamento (o mesmo arquivo roda no Actions e no navegador via Pyodide)
pipeline/processar.py       linha de comando: processa data/entrada, salva histórico, monta o site
pipeline/icones.py          gera os ícones PNG do app a partir dos SVG
site/                       página, PWA (manifest + service worker) e ícones
.github/workflows/          automação de processamento e publicação (na raiz do repositório)
```

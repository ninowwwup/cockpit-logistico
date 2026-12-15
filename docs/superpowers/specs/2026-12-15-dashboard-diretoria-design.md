# Link da diretoria (/dashboard/) — design curto (15/12/2026)

**Intenção:** a gestora envia à diretoria um link só com as tabelas do Acompanhamento Geral por canal, que
atualiza a cada base publicada, sem plano de ação, sem as outras abas e sem as bases.

**Decisões do usuário:** endereço próprio `https://ninowwwup.github.io/cockpit-logistico/dashboard/`; sem senha
no painel principal (aceito: o site é público, o painel completo continua acessível a quem souber o endereço).

**Abordagens:** (1) escolhida — página própria que carrega só um JSON agregado; (2) senha da equipe + dados
criptografados no painel principal — recusada pelo usuário por ora; (3) mesmo index.html com `?modo=diretoria`
— descartada: carregaria o dashboard.json inteiro (1,1 MB, com lista de pedidos) e expõe as abas via DOM.

**Desenho:**
- Pipeline gera `data/publicado/painel_diretoria.json` a cada publicação: meta (data_extracao, processado_em,
  arquivo), por canal: tabela data de referência × status (mesmos números das tabelas do Acompanhamento Geral,
  sem expedidos/cancelados), total em aberto, depósitos, rótulo da data de referência, e contagem SAP
  (pendentes de integração, bloqueadas) quando houver sap.json. Só agregados.
- `site/dashboard/index.html` + script próprio: cabeçalho "Cockpit Logístico · Acompanhamento Geral", data/hora
  da base, chips de canal, as 3 tabelas com o mesmo visual do painel (mesmo CSS e o mesmo renderizador das
  tabelas, compartilhado — nada de cópia do código), linha "SAP: N pendentes · N bloqueadas" sem link.
  Sem plano de ação, sem botões de importar/publicar/baixar/copiar/PNG, sem links para o painel.
- Atualiza sozinha: checa `data/versao.json?t=` a cada 60 s com a aba visível e recarrega o JSON.
- `noindex`, Open Graph próprio (título "Cockpit Logístico · Acompanhamento Geral"; mesma imagem), sem PWA/SW
  próprio; tema claro/escuro como o painel.

**Fica para o construtor:** nomes internos, como extrair o renderizador compartilhado.

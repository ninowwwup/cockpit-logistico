# Robô SAP do Cockpit Logístico

Roda no PC do analista, onde o SAP GUI já está aberto e logado. Ele **nunca faz login nem guarda senha do SAP**: apenas se anexa à sessão aberta via SAP GUI Scripting.

## O que faz
1. Lê o pedido de extração que o cockpit grava em `cockpit-logistico/data/solicitacoes/extracao_sap.json` (GitHub).
2. Executa **ZSD042** (variante do usuário SAP, datas de criação) e **VL06O** (datas planejadas de SM, lista por item) conforme as gravações originais.
3. Exporta para arquivo local (texto com tabulação), trata (cabeçalhos idênticos às planilhas de amostra, datas `dd/mm/aaaa`, números pt-BR), **anonimiza** (`Nome`, `Preço crédito`, `Recebedor mercadoria`, `Nome recebedor merc.`, `Criado por`) e gera `SAP_<TX>_<epoch ms>.csv` (UTF-8 com BOM, `;`).
4. Envia para `cockpit-logistico/data/entrada/` e atualiza `extracao_sap_status.json` (recebido, extraindo, enviando, concluido/erro, mais o heartbeat `robo_visto_em`).

Sem dados no período: a transação conclui com 0 linhas e nenhum arquivo é enviado.

## Instalação
1. Python 3.12+ para Windows e `py -3 -m pip install -r requirements.txt`.
2. **Habilitar o SAP GUI Scripting**: no SAP Logon, Opções > Acessibilidade e Scripting > Scripting > "Habilitar scripting". O servidor também precisa permitir (parâmetro `sapgui/user_scripting`; fale com o Basis se a opção estiver bloqueada).
3. Token do GitHub: *fine-grained*, restrito apenas a `ninowwwup/cockpit-logistico`, permissão **Contents: Read and write**.
4. Copie `config.exemplo.json` para `config.local.json` (ignorado pelo git) e preencha `github.token` e `sap.usuario`. Também aceita a variável de ambiente `COCKPIT_GITHUB_TOKEN`.

Opções úteis: `sap.layout_vl06o` (ex.: `/COCKPIT`, vazio = não troca o layout), `sap.exportacao` (`pc` padrão, ou `xxl` = Excel como na gravação), `sap.numero` (`auto`, `ptbr` ou `en`: como o SAP escreve números no arquivo), `agendado.*`, `ciclo.*`.

## Como testar, passo a passo
1. **Só o tratamento do arquivo** (sem SAP, sem GitHub):
   `py -3 robo_sap.py --teste-parse C:\caminho\exportacao.txt` (aceita `.txt`, `.csv` ou `.xlsx`). Mostra tipo, linhas, avisos e grava o CSV em `saida\teste_parse\`.
2. **SAP, sem enviar** (SAP aberto e logado):
   `py -3 robo_sap.py --uma-vez --zsd042 2026-12-01 2026-12-05 --sem-envio`
   e depois `--vl06o 2026-12-01 2026-12-10`. O CSV fica em `saida\enviados\`. Confira as linhas.
3. **Real**: o mesmo comando sem `--sem-envio`, depois `--agendado` e por fim `--ciclo` (deixe rodando e peça uma extração pelo site).
4. Testes automatizados (sem SAP/rede), a partir de `cockpit-logistico`: `py -3 -m pytest robo/tests`.

## Modos
- `--ciclo`: consulta o pedido a cada `ciclo.intervalo_s` (120 s); cada `id` é processado uma única vez; heartbeat só quando o `robo_visto_em` publicado tem mais de 30 min (sem commit à toa); o laço sobrevive a qualquer erro (menos Ctrl+C) e o pedido só é marcado como tratado depois do resultado. A trava `sap.lock` guarda PID e hora de início do processo (instale `psutil` para checagem mais precisa; opcional). `instalar_agendamento.ps1` configura reinício automático em falha.
- `--agendado`: ZSD042 dos últimos 7 dias e VL06O de hoje a +7 (configurável; ou os últimos intervalos pedidos, se `usar_ultimos_intervalos_solicitados`). Espera até `espera_max_sap_min` se uma extração do ciclo estiver em curso.
- `--uma-vez`, `--teste-parse`, `--sem-envio`, `--config <arquivo>`.

Travas em `saida\`: `ciclo.lock` (uma única instância do ciclo) e `sap.lock` (uma extração por vez na sessão SAP). Logs rotativos em `logs\robo.log`.

## Agendamento (sem administrador)
`powershell -ExecutionPolicy Bypass -File .\instalar_agendamento.ps1 -Horario 07:30` registra `CockpitRoboSAP-Ciclo` (ao logon) e `CockpitRoboSAP-Agendado` (seg-sex). Para remover: `remover_agendamento.ps1`. As tarefas rodam na sessão do usuário (o SAP GUI precisa estar aberto e logado).

## Solução de problemas (IDs de exportação)
Cada passo do SAP usa `achar()`, que falha com mensagem do tipo *"Passo 'Exportar: pasta (DY_PATH)': elemento SAP '...' não encontrado"*. Os trechos que mais podem variar entre versões do SAP GUI estão em `sapgui.py`:
- Menu de contexto da grade: `selectContextMenuItem "&PC"` (arquivo local) ou `"&XXL"`.
- Pop-up de formato: ID do radio em `ID_RADIO_FORMATO` (ou `sap.id_radio_formato` no config) e `sap.formato_pc` (0 = sem conversão). Use o gravador do SAP (Alt+F12 > Script Recording) para ver os IDs reais e ajuste.
- Pop-up de arquivo: `wnd[1]/usr/ctxtDY_PATH`, `ctxtDY_FILENAME`, botão gravar `wnd[1]/tbar[0]/btn[0]`, substituir `btn[11]`.
- Layout da VL06O (`ID_GRID_LAYOUTS`, `&MB_VARIANT`/`&LOAD`): deixe `layout_vl06o` vazio se não for usar.
- Se os números vierem errados (ex.: `4.000` virando `4`), ajuste `sap.numero` para `ptbr`.
- Se `exportacao: "pc"` não funcionar, use `"xxl"` (precisa do Excel instalado; só o Excel aberto pelo próprio robô pode ser encerrado, e apenas com `excel.permitir_encerrar_excel_travado: true`).
- Arquivos brutos (sem anonimizar) são apagados após o tratamento (`sap.manter_bruto: false`).

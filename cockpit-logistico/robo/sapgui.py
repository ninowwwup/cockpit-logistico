# -*- coding: utf-8 -*-
"""Automação do SAP GUI Scripting (reaproveita a sessão já aberta e logada).

Os IDs abaixo reproduzem as gravações ZSD042/VL06O. Os trechos de exportação
(&PC / diálogo de arquivo) usam os IDs padrão do SAP e podem variar por versão:
cada findById passa por `achar()`, que informa o passo e o ID quando falha.
"""
from __future__ import annotations

import datetime as dt
import logging
import os
import subprocess
import time
from pathlib import Path

log = logging.getLogger("robo.sap")

GRID = "wnd[0]/usr/cntlGRID1/shellcont/shell/shellcont[1]/shell"
ID_RADIO_FORMATO = ("wnd[1]/usr/subSUBSCREEN_STEPLOOP:SAPLSPO5:0150/sub:SAPLSPO5:0150/"
                    "radSPOPLI-SELFLAG[{i},0]")
ID_GRID_LAYOUTS = "wnd[1]/usr/ssubD0500_SUBSCREEN:SAPLSLVC_DIALOG:0501/cntlG51_CONTAINER/shellcont/shell"


class ErroSap(Exception):
    """Erro com mensagem já em pt-BR, pronta para o status."""


# ---------------------------------------------------------------- utilitários
def data_sap(valor: str) -> str:
    """'2026-12-01' (ou dd.mm.aaaa/dd/mm/aaaa) -> '01.12.2026'."""
    v = str(valor).strip()
    for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%d/%m/%Y"):
        try:
            return dt.datetime.strptime(v, fmt).strftime("%d.%m.%Y")
        except ValueError:
            pass
    raise ErroSap(f"Data inválida '{valor}' (use aaaa-mm-dd).")


def achar(session, id_: str, passo: str):
    try:
        return session.findById(id_)
    except Exception as e:  # com_error do pywin32
        raise ErroSap(f"Passo '{passo}': elemento SAP '{id_}' não encontrado ({_msg(e)}). "
                      f"Ajuste o ID no sapgui.py ou grave o passo novamente.") from e


def existe(session, id_: str) -> bool:
    try:
        session.findById(id_)
        return True
    except Exception:
        return False


def _msg(e) -> str:
    return str(e).replace("\n", " ")[:160]


def definir_texto(session, id_, valor, passo):
    achar(session, id_, passo).text = valor


def pressionar(session, id_, passo):
    try:
        achar(session, id_, passo).press()
    except ErroSap:
        raise
    except Exception as e:
        raise ErroSap(f"Passo '{passo}': não consegui pressionar '{id_}' ({_msg(e)}).") from e


def aguardar(session, timeout_s: float, passo: str = ""):
    """Espera a sessão SAP ficar livre (Busy = False)."""
    fim = time.time() + timeout_s
    time.sleep(0.2)
    while time.time() < fim:
        try:
            if not session.Busy:
                return
        except Exception:
            return
        time.sleep(0.3)
    raise ErroSap(f"Tempo esgotado ({int(timeout_s)} s) aguardando o SAP no passo '{passo}'.")


# Mensagens de "nenhum dado" do SAP (sem acento, minúsculas). Só estas, ou mensagem do tipo S/I (sucesso/informação)
# com texto de ausência de dados, contam como zero linhas; E/A/W sempre viram erro.
_SEM_DADOS = ("nenhum registro", "nenhum dado", "nenhuma remessa", "nenhum documento", "nao ha dados",
              "no data", "no records", "nenhum item", "nao foram encontrad", "nao existem dados")


def sem_dados(txt: str, tipo: str) -> bool:
    import unicodedata
    if not txt or (tipo or "").upper() in ("E", "A", "W", "X"):
        return False
    t = unicodedata.normalize("NFKD", txt).encode("ascii", "ignore").decode().lower()
    return any(p in t for p in _SEM_DADOS) and (tipo or "").upper() in ("S", "I", "")


def barra_status(session) -> tuple[str, str]:
    try:
        sb = session.findById("wnd[0]/sbar")
        return (sb.text or "").strip(), (sb.messageType or "")
    except Exception:
        return "", ""


# ---------------------------------------------------------------- conexão
def conectar(cfg: dict):
    """Anexa-se à sessão SAP GUI já aberta. Nunca faz login."""
    try:
        import win32com.client  # type: ignore
    except ImportError as e:
        raise ErroSap("Biblioteca pywin32 não instalada (pip install -r requirements.txt).") from e
    try:
        app = win32com.client.GetObject("SAPGUI").GetScriptingEngine
    except Exception as e:
        raise ErroSap("SAP GUI não está aberto ou o Scripting está desativado. Abra o SAP, faça login e "
                      "habilite o scripting (veja o LEIAME).") from e
    try:
        n_con = app.Children.Count
    except Exception as e:
        raise ErroSap(f"Não consegui listar as conexões do SAP GUI ({_msg(e)}).") from e
    if n_con == 0:
        raise ErroSap("Nenhuma conexão SAP aberta. Abra o SAP e faça login antes de extrair.")
    sessoes = []
    for i in range(n_con):
        con = app.Children(i)
        for j in range(con.Children.Count):
            sessoes.append((i, j, con.Children(j)))
    if not sessoes:
        raise ErroSap("O SAP está aberto, mas sem sessão ativa (faça login).")
    usuario = (cfg["sap"].get("usuario") or "").lower()
    for _, _, s in sessoes:
        try:
            if usuario and (s.Info.User or "").lower() == usuario:
                return s
        except Exception:
            pass
    ci, si = int(cfg["sap"]["conexao_indice"]), int(cfg["sap"]["sessao_indice"])
    for i, j, s in sessoes:
        if (i, j) == (ci, si):
            return s
    return sessoes[0][2]


def iniciar_transacao(session, tx: str, timeout_s: float):
    achar(session, "wnd[0]", f"{tx}: janela principal").maximize()
    definir_texto(session, "wnd[0]/tbar[0]/okcd", f"/n{tx.lower()}", f"{tx}: campo de comando")
    session.findById("wnd[0]").sendVKey(0)
    aguardar(session, timeout_s, f"{tx}: abrir transação")
    txt, tipo = barra_status(session)
    if tipo == "E":
        raise ErroSap(f"SAP não abriu a transação {tx}: {txt}")


# ---------------------------------------------------------------- transações
def preencher_zsd042(session, cfg: dict, de: str, ate: str):
    t = float(cfg["sap"]["timeout_s"])
    iniciar_transacao(session, "ZSD042", t)
    pressionar(session, "wnd[0]/tbar[1]/btn[17]", "ZSD042: buscar variante")
    aguardar(session, t, "ZSD042: diálogo de variante")
    definir_texto(session, "wnd[1]/usr/txtV-LOW", cfg["sap"]["usuario"], "ZSD042: usuário da variante")
    if existe(session, "wnd[1]/usr/txtENAME-LOW"):
        definir_texto(session, "wnd[1]/usr/txtENAME-LOW", "", "ZSD042: limpar criador da variante")
    pressionar(session, "wnd[1]/tbar[0]/btn[8]", "ZSD042: carregar variante")
    aguardar(session, t, "ZSD042: carregar variante")
    definir_texto(session, "wnd[0]/usr/ctxtS_ERDAT-LOW", data_sap(de), "ZSD042: data inicial")
    definir_texto(session, "wnd[0]/usr/ctxtS_ERDAT-HIGH", data_sap(ate), "ZSD042: data final")
    pressionar(session, "wnd[0]/tbar[1]/btn[8]", "ZSD042: executar")
    aguardar(session, t, "ZSD042: executar")


def preencher_vl06o(session, cfg: dict, de: str, ate: str):
    t = float(cfg["sap"]["timeout_s"])
    iniciar_transacao(session, "VL06O", t)
    pressionar(session, "wnd[0]/usr/btnBUTTON6", "VL06O: botão da seleção (BUTTON6)")
    aguardar(session, t, "VL06O: BUTTON6")
    definir_texto(session, "wnd[0]/usr/ctxtIT_WADAT-LOW", data_sap(de), "VL06O: data inicial")
    definir_texto(session, "wnd[0]/usr/ctxtIT_WADAT-HIGH", data_sap(ate), "VL06O: data final")
    pressionar(session, "wnd[0]/tbar[1]/btn[8]", "VL06O: executar")
    aguardar(session, t, "VL06O: executar")
    if existe(session, GRID) or existe(session, "wnd[0]/usr/cntlGRID1"):
        pressionar(session, "wnd[0]/tbar[1]/btn[18]", "VL06O: lista em nível de item (btn[18])")
        aguardar(session, t, "VL06O: nível de item")


def aplicar_layout(session, nome: str, timeout_s: float):
    """Carrega o layout ALV `nome` (ex.: /COCKPIT). NÃO gravado: validar no SAP real."""
    shell = achar(session, GRID, "Layout: grade ALV")
    shell.pressToolbarContextButton("&MB_VARIANT")
    shell.selectContextMenuItem("&LOAD")
    aguardar(session, timeout_s, "Layout: abrir seleção")
    grade = achar(session, ID_GRID_LAYOUTS, "Layout: lista de layouts")
    for i in range(int(grade.RowCount)):
        for col in ("VARIANT", "TEXT"):
            try:
                if str(grade.GetCellValue(i, col)).strip().lower() == nome.strip().lower():
                    grade.selectedRows = str(i)
                    grade.doubleClickCurrentCell()
                    aguardar(session, timeout_s, "Layout: aplicar")
                    return
            except Exception:
                continue
    raise ErroSap(f"Layout '{nome}' não encontrado na lista de layouts do SAP (VL06O).")


# ---------------------------------------------------------------- exportação
def aguardar_arquivo(caminho: Path, timeout_s: float):
    fim = time.time() + timeout_s
    ultimo = -1
    while time.time() < fim:
        if caminho.exists():
            tam = caminho.stat().st_size
            if tam > 0 and tam == ultimo:
                return
            ultimo = tam
        time.sleep(0.7)
    raise ErroSap(f"O SAP não gerou o arquivo de exportação em {int(timeout_s)} s: {caminho}")


def exportar_pc(session, cfg: dict, destino: Path):
    t = float(cfg["sap"]["timeout_s"])
    if destino.exists():
        destino.unlink()
    shell = achar(session, GRID, "Exportar: grade ALV")
    shell.contextMenu()
    shell.selectContextMenuItem("&PC")
    aguardar(session, t, "Exportar: menu &PC")
    # formato (0 = sem conversão / texto com tabulação)
    idx = int(cfg["sap"].get("formato_pc", 0))
    radio = cfg["sap"].get("id_radio_formato") or ID_RADIO_FORMATO.format(i=idx)
    achar(session, radio, "Exportar: formato do arquivo (sem conversão)").select()
    pressionar(session, "wnd[1]/tbar[0]/btn[0]", "Exportar: confirmar formato")
    aguardar(session, t, "Exportar: confirmar formato")
    definir_texto(session, "wnd[1]/usr/ctxtDY_PATH", str(destino.parent), "Exportar: pasta (DY_PATH)")
    definir_texto(session, "wnd[1]/usr/ctxtDY_FILENAME", destino.name, "Exportar: nome do arquivo (DY_FILENAME)")
    pressionar(session, "wnd[1]/tbar[0]/btn[0]", "Exportar: gravar arquivo")
    aguardar(session, t, "Exportar: gravar")
    if existe(session, "wnd[1]/tbar[0]/btn[11]") and existe(session, "wnd[1]/usr/ctxtDY_FILENAME"):
        pressionar(session, "wnd[1]/tbar[0]/btn[11]", "Exportar: substituir arquivo existente")
        aguardar(session, t, "Exportar: substituir")
    aguardar_arquivo(destino, t)


def exportar_xxl(session, cfg: dict, destino: Path) -> Path:
    """Caminho legado (gravação original): &XXL abre o Excel; salvamos como .xlsx."""
    t = float(cfg["sap"]["timeout_s"])
    destino = destino.with_suffix(".xlsx")
    if destino.exists():
        destino.unlink()
    try:
        import win32com.client  # type: ignore
        try:
            win32com.client.GetActiveObject("Excel.Application")
            excel_ja_aberto = True
        except Exception:
            excel_ja_aberto = False
    except ImportError as e:
        raise ErroSap("pywin32 não instalado (necessário para exportação XXL).") from e
    shell = achar(session, GRID, "Exportar XXL: grade ALV")
    shell.contextMenu()
    shell.selectContextMenuItem("&XXL")
    aguardar(session, t, "Exportar XXL: menu")
    pressionar(session, "wnd[1]/tbar[0]/btn[20]", "Exportar XXL: btn[20]")
    pressionar(session, "wnd[1]/tbar[0]/btn[0]", "Exportar XXL: confirmar")
    xl, pid = None, None
    fim = time.time() + float(cfg["excel"]["timeout_s"])
    while time.time() < fim:
        try:
            xl = win32com.client.GetActiveObject("Excel.Application")
            if xl.Workbooks.Count > 0:
                break
        except Exception:
            pass
        time.sleep(1)
    else:
        raise ErroSap("O Excel não abriu a planilha da exportação XXL a tempo.")
    try:
        pid = _pid_janela(xl.Hwnd)
        wb = xl.ActiveWorkbook
        wb.SaveAs(str(destino), 51)
        wb.Close(False)
        if not excel_ja_aberto and xl.Workbooks.Count == 0:
            xl.Quit()
    except Exception as e:
        if cfg["excel"]["permitir_encerrar_excel_travado"] and pid and not excel_ja_aberto:
            log.warning("Encerrando o Excel iniciado pelo robô (PID %s).", pid)
            subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True)
        raise ErroSap(f"Falha ao salvar a planilha do Excel (XXL): {_msg(e)}") from e
    aguardar_arquivo(destino, t)
    return destino


def _pid_janela(hwnd) -> int | None:
    try:
        import win32process  # type: ignore
        return win32process.GetWindowThreadProcessId(hwnd)[1]
    except Exception:
        return None


# ---------------------------------------------------------------- orquestração
def extrair(session, cfg: dict, tx: str, de: str, ate: str, pasta: Path, epoch_ms: int) -> Path | None:
    """Executa a transação e exporta. Devolve o arquivo bruto, ou None se não houver dados."""
    tx = tx.upper()
    pasta.mkdir(parents=True, exist_ok=True)
    t = float(cfg["sap"]["timeout_s"])
    if tx == "ZSD042":
        preencher_zsd042(session, cfg, de, ate)
    elif tx == "VL06O":
        preencher_vl06o(session, cfg, de, ate)
    else:
        raise ErroSap(f"Transação desconhecida: {tx}")
    if not existe(session, GRID):
        txt, tipo = barra_status(session)
        if sem_dados(txt, tipo):
            log.info("%s sem dados; barra de status (%s): %s", tx, tipo or "-", txt)
            return None
        if txt:   # erro (E), abortar (A), aviso (W) ou mensagem desconhecida: NÃO é "0 linhas"
            raise ErroSap(f"{tx}: o SAP respondeu com a mensagem [{tipo or '?'}] {txt}")
        raise ErroSap(f"{tx}: a grade de resultados não apareceu e não há mensagem na barra de status "
                      f"(ID esperado: {GRID}).")
    if tx == "VL06O" and cfg["sap"].get("layout_vl06o"):
        aplicar_layout(session, cfg["sap"]["layout_vl06o"], t)
    destino = pasta / f"bruto_{tx}_{epoch_ms}.txt"
    if (cfg["sap"].get("exportacao") or "pc").lower() == "xxl":
        return exportar_xxl(session, cfg, destino)
    exportar_pc(session, cfg, destino)
    return destino

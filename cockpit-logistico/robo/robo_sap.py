# -*- coding: utf-8 -*-
"""Robô SAP do Cockpit Logístico.

Uso (veja o LEIAME.md):
  py -3 robo_sap.py --teste-parse arquivo.txt
  py -3 robo_sap.py --uma-vez --zsd042 2026-12-01 2026-12-05 [--vl06o DE ATE] [--sem-envio]
  py -3 robo_sap.py --agendado
  py -3 robo_sap.py --ciclo
"""
from __future__ import annotations

import argparse
import datetime as dt
import logging
import logging.handlers
import os
import sys
import time
from contextlib import contextmanager
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import config as cfgmod  # noqa: E402
import parse_sap  # noqa: E402
import sapgui  # noqa: E402
import solicitacoes as sol  # noqa: E402
from github_api import ErroGitHub, GitHub  # noqa: E402

log = logging.getLogger("robo")


# ---------------------------------------------------------------- infraestrutura
def configurar_log(cfg: dict):
    pasta = Path(cfg["pastas"]["logs"])
    pasta.mkdir(parents=True, exist_ok=True)
    raiz = logging.getLogger()
    raiz.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    fh = logging.handlers.RotatingFileHandler(pasta / "robo.log", maxBytes=1_000_000, backupCount=5, encoding="utf-8")
    fh.setFormatter(fmt)
    raiz.addHandler(fh)
    if sys.stdout and sys.stdout.isatty():
        sh = logging.StreamHandler()
        sh.setFormatter(fmt)
        raiz.addHandler(sh)


def _pid_vivo(pid: int) -> bool:
    if os.name != "nt":
        try:
            os.kill(pid, 0)
            return True
        except OSError:
            return False
    import ctypes
    h = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)  # QUERY_LIMITED_INFORMATION
    if not h:
        return False
    ctypes.windll.kernel32.CloseHandle(h)
    return True


@contextmanager
def trava(caminho: Path, espera_s: float = 0, descricao: str = "robô"):
    """Arquivo de trava (O_EXCL) com limpeza de trava órfã (PID morto)."""
    caminho.parent.mkdir(parents=True, exist_ok=True)
    fim = time.time() + espera_s
    while True:
        try:
            fd = os.open(str(caminho), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.write(fd, str(os.getpid()).encode())
            os.close(fd)
            break
        except FileExistsError:
            try:
                pid = int(caminho.read_text().strip() or 0)
            except Exception:
                pid = 0
            if not pid or not _pid_vivo(pid):
                try:
                    caminho.unlink()
                except OSError:
                    pass
                continue
            if time.time() >= fim:
                raise SystemExit(f"Já existe outra instância ({descricao}) em execução (PID {pid}).")
            time.sleep(5)
    try:
        yield
    finally:
        try:
            caminho.unlink()
        except OSError:
            pass


# ---------------------------------------------------------------- núcleo
class Robo:
    def __init__(self, cfg: dict, enviar: bool = True, gh: GitHub | None = None, conectar=None):
        self.cfg, self.enviar = cfg, enviar
        self.saida = Path(cfg["pastas"]["saida"])
        self.estado = sol.Estado(self.saida)
        self.gh = gh
        self._conectar = conectar or sapgui.conectar
        if enviar and gh is None:
            cfgmod.exigir_github(cfg)
            g = cfg["github"]
            self.gh = GitHub(g["token"], g["repo"], g["branch"])

    # --- status
    def publicar_status(self, id_, estado, mensagem, transacoes=None):
        st = sol.montar_status(id_, estado, mensagem, transacoes, self.estado.get("robo_visto_em"))
        self.estado.set(robo_visto_em=st["robo_visto_em"])
        log.info("Status %s [%s]: %s", id_, estado, mensagem)
        if self.enviar and self.gh:
            try:
                self.gh.gravar_json(self.cfg["github"]["arquivo_status"], st, f"robô SAP: status {estado} ({id_})")
            except ErroGitHub as e:
                log.error("Não consegui gravar o status: %s", e)
        return st

    def heartbeat(self, forcar=False):
        if not (self.enviar and self.gh):
            return
        ultimo = self.estado.get("heartbeat_epoch", 0)
        if not forcar and time.time() - ultimo < float(self.cfg["ciclo"]["heartbeat_min"]) * 60:
            return
        g = self.cfg["github"]
        atual, _ = self.gh.ler_json(g["arquivo_status"])
        atual = atual or {"id": "", "estado": "concluido", "mensagem": "Robô ativo, aguardando pedidos.",
                          "atualizado_em": sol.agora_iso(), "transacoes": {}}
        atual["robo_visto_em"] = sol.agora_iso()
        self.gh.gravar_json(g["arquivo_status"], atual, "robô SAP: heartbeat")
        self.estado.set(heartbeat_epoch=time.time(), robo_visto_em=atual["robo_visto_em"])
        log.info("Heartbeat enviado.")

    # --- processamento
    def processar(self, id_: str, intervalos: dict, sessao=None) -> dict:
        """intervalos: {'ZSD042': (de, ate), 'VL06O': (de, ate)}. Devolve o status final."""
        res: dict = {tx: {"estado": "recebido", "linhas": 0, "arquivo": ""} for tx in intervalos}
        self.publicar_status(id_, "recebido", "Pedido recebido pelo robô.", res)
        if not intervalos:
            return self.publicar_status(id_, "erro", "Pedido sem transações válidas (ZSD042/VL06O).", res)
        try:
            cfgmod.exigir_usuario_sap(self.cfg) if "ZSD042" in intervalos else None
            sess = sessao or self._conectar(self.cfg)
        except (sapgui.ErroSap, cfgmod.ErroConfig) as e:
            for r in res.values():
                r["estado"] = "erro"
            return self.publicar_status(id_, "erro", str(e), res)

        houve_erro, msgs = False, []
        for tx, (de, ate) in intervalos.items():
            res[tx]["estado"] = "extraindo"
            self.publicar_status(id_, "extraindo", f"Extraindo {tx} ({de} a {ate}).", res)
            try:
                epoch = int(time.time() * 1000)
                bruto = sapgui.extrair(sess, self.cfg, tx, de, ate, self.saida / "export", epoch)
                if bruto is None:
                    res[tx].update(estado="concluido", linhas=0, arquivo="")
                    msgs.append(f"{tx}: sem dados no período")
                    continue
                try:
                    df, tipo, avisos = parse_sap.parse_arquivo(bruto, tx, self.cfg["sap"].get("numero", "auto"))
                finally:
                    if not self.cfg["sap"].get("manter_bruto") and Path(bruto).exists():
                        Path(bruto).unlink()
                for a in avisos:
                    log.warning("%s: %s", tx, a)
                nome = parse_sap.nome_arquivo(tx, epoch)
                local = parse_sap.gravar_csv(df, self.saida / "enviados" / nome)
                res[tx].update(linhas=len(df), arquivo=nome)
                if self.enviar and self.gh:
                    res[tx]["estado"] = "enviando"
                    self.publicar_status(id_, "enviando", f"Enviando {nome}.", res)
                    self.gh.gravar(f"{self.cfg['github']['pasta_entrada']}/{nome}", local.read_bytes(),
                                   f"robô SAP: {nome} ({len(df)} linhas)")
                res[tx]["estado"] = "concluido"
                msgs.append(f"{tx}: {len(df)} linhas")
            except (sapgui.ErroSap, parse_sap.ErroParse, ErroGitHub, OSError) as e:
                log.exception("Falha em %s", tx)
                res[tx]["estado"] = "erro"
                res[tx]["mensagem"] = str(e)[:300]
                houve_erro = True
                msgs.append(f"{tx}: ERRO - {e}")
        resumo = "; ".join(msgs)
        return self.publicar_status(id_, "erro" if houve_erro else "concluido", resumo[:900], res)

    def tratar_pedido(self, pedido: dict, status_remoto=None):
        if not sol.precisa_processar(pedido, self.estado.get("ultimo_id"), status_remoto):
            return None
        interv = sol.intervalos_do_pedido(pedido)
        self.estado.set(ultimo_id=pedido["id"],
                        ultimos_intervalos={k: list(v) for k, v in interv.items()} or self.estado.get("ultimos_intervalos"))
        with trava(Path(self.cfg["pastas"]["saida"]) / "sap.lock", espera_s=600, descricao="extração SAP"):
            return self.processar(pedido["id"], interv)

    def ciclo_uma_vez(self):
        g = self.cfg["github"]
        pedido, _ = self.gh.ler_json(g["arquivo_pedido"])
        status, _ = self.gh.ler_json(g["arquivo_status"])
        if pedido and sol.precisa_processar(pedido, self.estado.get("ultimo_id"), status):
            return self.tratar_pedido(pedido, status)
        self.heartbeat()
        return None


# ---------------------------------------------------------------- CLI
def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Robô SAP do Cockpit Logístico")
    modo = ap.add_mutually_exclusive_group(required=True)
    modo.add_argument("--ciclo", action="store_true", help="consulta pedidos do cockpit continuamente")
    modo.add_argument("--agendado", action="store_true", help="extrai ZSD042 e VL06O com intervalos padrão")
    modo.add_argument("--uma-vez", action="store_true", help="extração manual (use --zsd042/--vl06o)")
    modo.add_argument("--teste-parse", metavar="ARQUIVO", help="só trata e anonimiza um arquivo local (sem SAP/GitHub)")
    ap.add_argument("--zsd042", nargs=2, metavar=("DE", "ATE"), help="aaaa-mm-dd aaaa-mm-dd")
    ap.add_argument("--vl06o", nargs=2, metavar=("DE", "ATE"), help="aaaa-mm-dd aaaa-mm-dd")
    ap.add_argument("--sem-envio", action="store_true", help="não envia ao GitHub (grava só em saida/enviados)")
    ap.add_argument("--config", help="caminho do config (padrão: robo/config.local.json)")
    a = ap.parse_args(argv)

    try:
        cfg = cfgmod.carregar(a.config)
    except cfgmod.ErroConfig as e:
        print(f"ERRO: {e}")
        return 2
    configurar_log(cfg)

    if a.teste_parse:
        try:
            df, tipo, avisos = parse_sap.parse_arquivo(a.teste_parse, None, cfg["sap"].get("numero", "auto"))
        except (parse_sap.ErroParse, OSError) as e:
            print(f"ERRO: {e}")
            return 1
        destino = parse_sap.gravar_csv(df, Path(cfg["pastas"]["saida"]) / "teste_parse"
                                       / parse_sap.nome_arquivo(tipo, int(time.time() * 1000)))
        print(f"Tipo: {tipo} | linhas: {len(df)} | colunas: {len(df.columns)}")
        for av in avisos:
            print("AVISO:", av)
        print("Primeiras linhas (anonimizadas):")
        print(df.head(3).to_string())
        print(f"CSV gravado em: {destino}")
        return 0

    try:
        robo = Robo(cfg, enviar=not a.sem_envio)
    except cfgmod.ErroConfig as e:
        print(f"ERRO: {e}")
        return 2

    saida = Path(cfg["pastas"]["saida"])
    if a.uma_vez:
        interv = {}
        if a.zsd042:
            interv["ZSD042"] = tuple(a.zsd042)
        if a.vl06o:
            interv["VL06O"] = tuple(a.vl06o)
        if not interv:
            print("Informe --zsd042 DE ATE e/ou --vl06o DE ATE (aaaa-mm-dd).")
            return 2
        with trava(saida / "sap.lock", 0, "extração SAP"):
            st = robo.processar("manual-" + dt.datetime.now().strftime("%Y%m%d-%H%M%S"), interv)
        print(st["estado"], "-", st["mensagem"])
        return 0 if st["estado"] == "concluido" else 1

    if a.agendado:
        interv = sol.intervalos_agendados(cfg["agendado"], robo.estado.get("ultimos_intervalos"))
        espera = float(cfg["agendado"]["espera_max_sap_min"]) * 60
        with trava(saida / "sap.lock", espera, "extração SAP"):
            st = robo.processar(sol.id_agendado(), interv)
        return 0 if st["estado"] == "concluido" else 1

    # --ciclo
    with trava(saida / "ciclo.lock", 0, "modo ciclo"):
        log.info("Robô em ciclo iniciado (a cada %s s).", cfg["ciclo"]["intervalo_s"])
        while True:
            try:
                robo.ciclo_uma_vez()
            except ErroGitHub as e:
                log.error("GitHub indisponível: %s", e)
            except Exception:
                log.exception("Erro inesperado no ciclo")
            time.sleep(float(cfg["ciclo"]["intervalo_s"]))


if __name__ == "__main__":
    sys.exit(main())

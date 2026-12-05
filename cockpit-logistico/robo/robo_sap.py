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
from github_api import ErroGitHub, ErroLimiteGitHub, GitHub  # noqa: E402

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


def _inicio_processo(pid: int):
    """Momento (epoch, s) em que o processo `pid` começou, ou None se não der para saber.
    psutil se estiver instalado; senão GetProcessTimes (Windows) ou /proc (Linux)."""
    try:
        import psutil  # opcional
        return float(psutil.Process(pid).create_time())
    except ImportError:
        pass
    except Exception:
        return None
    try:
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes
            k32 = ctypes.windll.kernel32
            h = k32.OpenProcess(0x1000, False, pid)
            if not h:
                return None
            try:
                c, e, k, u = (wintypes.FILETIME() for _ in range(4))
                if not k32.GetProcessTimes(h, ctypes.byref(c), ctypes.byref(e), ctypes.byref(k), ctypes.byref(u)):
                    return None
                return ((c.dwHighDateTime << 32) | c.dwLowDateTime) / 1e7 - 11644473600
            finally:
                k32.CloseHandle(h)
        stat = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
        ticks = int(stat[19])
        btime = next(int(l.split()[1]) for l in Path("/proc/stat").read_text().splitlines() if l.startswith("btime"))
        return btime + ticks / os.sysconf("SC_CLK_TCK")
    except Exception:
        return None


def _trava_ativa(conteudo: str) -> bool:
    """A trava guarda 'PID;INICIO'. Está ativa se o PID existe E (quando dá para comparar) é o mesmo processo
    que a criou: o Windows reaproveita PIDs, então só o PID não basta."""
    partes = (conteudo or "").strip().split(";")
    try:
        pid = int(partes[0])
    except ValueError:
        return False
    if not pid or not _pid_vivo(pid):
        return False
    try:
        gravado = float(partes[1])
    except (IndexError, ValueError):
        return True            # trava antiga (só o PID): confia no PID
    atual = _inicio_processo(pid)
    return atual is None or abs(atual - gravado) < 5


@contextmanager
def trava(caminho: Path, espera_s: float = 0, descricao: str = "robô"):
    """Arquivo de trava (O_EXCL) com limpeza de trava órfã (PID morto ou reaproveitado por outro processo)."""
    caminho.parent.mkdir(parents=True, exist_ok=True)
    fim = time.time() + espera_s
    while True:
        try:
            fd = os.open(str(caminho), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            inicio = _inicio_processo(os.getpid())
            os.write(fd, f"{os.getpid()};{inicio if inicio is not None else ''}".encode())
            os.close(fd)
            break
        except FileExistsError:
            try:
                conteudo = caminho.read_text()
                pid = int(conteudo.strip().split(";")[0] or 0)
            except Exception:
                conteudo, pid = "", 0
            if not _trava_ativa(conteudo):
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


def _epoch_iso(txt):
    """'2026-12-05T10:00:00Z' -> epoch (s), ou None."""
    try:
        return dt.datetime.strptime(txt, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc).timestamp()
    except (TypeError, ValueError):
        return None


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

    def heartbeat(self, forcar=False, atual=None):
        """Sinal de vida: só grava (e portanto só gera commit) quando o `robo_visto_em` publicado está mais velho
        que ciclo.heartbeat_min. `atual` = status já lido neste ciclo (evita nova leitura)."""
        if not (self.enviar and self.gh):
            return
        g = self.cfg["github"]
        limite = float(self.cfg["ciclo"]["heartbeat_min"]) * 60
        if atual is None:
            atual, _ = self.gh.ler_json(g["arquivo_status"])
        visto = _epoch_iso((atual or {}).get("robo_visto_em")) or self.estado.get("heartbeat_epoch", 0)
        if not forcar and time.time() - visto < limite:
            return
        atual = atual or {"id": "", "estado": "concluido", "mensagem": "Robô ativo, aguardando pedidos.",
                          "atualizado_em": sol.agora_iso(), "transacoes": {}}
        atual["robo_visto_em"] = sol.agora_iso()
        self.gh.gravar_json(g["arquivo_status"], dict(atual), "robô SAP: heartbeat")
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
        self.estado.set(ultimos_intervalos={k: list(v) for k, v in interv.items()} or self.estado.get("ultimos_intervalos"))
        # O id só vira "já tratado" DEPOIS do resultado: sucesso, ou erro terminal (status "erro" publicado, ou a
        # 3a falha inesperada seguida). Se a espera da trava estourar (SystemExit) ou algo cair no meio, o pedido
        # continua pendente e é tentado de novo no próximo ciclo.
        try:
            with trava(Path(self.cfg["pastas"]["saida"]) / "sap.lock", espera_s=600, descricao="extração SAP"):
                st = self.processar(pedido["id"], interv)
        except SystemExit:
            raise
        except Exception as e:  # noqa: BLE001 -- falha inesperada: tenta de novo, no máximo 3 vezes por pedido
            falhas = self.estado.get("falhas", {})
            n = (falhas.get("n", 0) + 1) if falhas.get("id") == pedido["id"] else 1
            self.estado.set(falhas={"id": pedido["id"], "n": n})
            if n < 3:
                raise
            log.exception("Pedido %s falhou %d vezes; marcado como erro.", pedido["id"], n)
            st = self.publicar_status(pedido["id"], "erro", f"Falha inesperada do robô: {str(e)[:300]}", {})
        self.estado.set(ultimo_id=pedido["id"], falhas={})
        return st

    def ciclo_uma_vez(self):
        g = self.cfg["github"]
        pedido, _ = self.gh.ler_json(g["arquivo_pedido"])
        status, _ = self.gh.ler_json(g["arquivo_status"])
        if pedido and sol.precisa_processar(pedido, self.estado.get("ultimo_id"), status):
            return self.tratar_pedido(pedido, status)
        self.heartbeat(atual=status)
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
            espera = float(cfg["ciclo"]["intervalo_s"])
            try:
                robo.ciclo_uma_vez()
            except KeyboardInterrupt:
                raise
            except ErroLimiteGitHub as e:
                log.error("%s", e)
                espera = max(espera, min(e.espera_s, 900))
            except ErroGitHub as e:
                log.error("GitHub indisponível: %s", e)
            except BaseException:   # inclusive SystemExit da espera da trava: o ciclo NUNCA morre sozinho
                log.exception("Erro inesperado no ciclo")
            time.sleep(espera)


if __name__ == "__main__":
    sys.exit(main())

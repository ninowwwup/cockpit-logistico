# -*- coding: utf-8 -*-
"""Cliente mínimo da GitHub Contents API (urllib, sem dependências)."""
from __future__ import annotations

import base64
import json
import logging
import time
import urllib.error
import urllib.parse
import urllib.request

log = logging.getLogger("robo.github")


class ErroGitHub(Exception):
    pass


class ErroLimiteGitHub(ErroGitHub):
    """403/429 por limite de requisições (primário ou secundário): NÃO é falta de permissão; basta esperar."""

    def __init__(self, msg, espera_s: float = 60):
        super().__init__(msg)
        self.espera_s = espera_s


def _limite_de_requisicoes(codigo, headers, det) -> float | None:
    """Segundos a esperar se a resposta de erro é limite de requisições do GitHub; senão None."""
    if codigo not in (403, 429):
        return None
    h = {k.lower(): v for k, v in dict(headers or {}).items()}
    texto = str((det or {}).get("message", "")).lower()
    if h.get("x-ratelimit-remaining") == "0" or "rate limit" in texto or "abuse" in texto or codigo == 429:
        try:
            if h.get("retry-after"):
                return max(1.0, float(h["retry-after"]))
            if h.get("x-ratelimit-reset"):
                return max(1.0, float(h["x-ratelimit-reset"]) - time.time())
        except ValueError:
            pass
        return 60.0
    return None


class GitHub:
    def __init__(self, token: str, repo: str, branch: str = "main", timeout: int = 30, opener=None):
        self.token, self.repo, self.branch, self.timeout = token, repo, branch, timeout
        self._abrir = opener or urllib.request.urlopen

    def _req(self, metodo, caminho, corpo=None):
        url = f"https://api.github.com/repos/{self.repo}/contents/{urllib.parse.quote(caminho)}"
        if metodo == "GET":
            url += f"?ref={urllib.parse.quote(self.branch)}"
        dados = json.dumps(corpo).encode("utf-8") if corpo is not None else None
        req = urllib.request.Request(url, data=dados, method=metodo, headers={
            "Authorization": f"Bearer {self.token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "cockpit-robo-sap",
            "Content-Type": "application/json"})
        try:
            with self._abrir(req, timeout=self.timeout) as r:
                return r.status, json.loads(r.read().decode("utf-8") or "{}")
        except urllib.error.HTTPError as e:
            try:
                det = json.loads(e.read().decode("utf-8"))
            except Exception:
                det = {}
            espera = _limite_de_requisicoes(e.code, getattr(e, "headers", None), det)
            if espera is not None:
                det["_limite_espera_s"] = espera
            return e.code, det
        except (urllib.error.URLError, OSError, TimeoutError) as e:
            raise ErroGitHub(f"Falha de rede ao acessar o GitHub: {e}") from e

    def ler(self, caminho):
        """Devolve (bytes|None, sha|None). 404 -> (None, None)."""
        st, js = self._req("GET", caminho)
        if st == 404:
            return None, None
        if st == 401:
            raise ErroGitHub("GitHub recusou o token (401). Verifique github.token.")
        self._checa_limite(st, js)
        if st == 403:
            raise ErroGitHub(f"Sem permissão de leitura em {self.repo} (403). O token precisa de 'Contents: read'.")
        if st != 200:
            raise ErroGitHub(f"GitHub respondeu {st} ao ler {caminho}: {js.get('message', '')}")
        return base64.b64decode(js.get("content", "")), js.get("sha")

    @staticmethod
    def _checa_limite(st, js):
        if "_limite_espera_s" in js:
            raise ErroLimiteGitHub(f"Limite de requisições do GitHub atingido ({st}); aguardando "
                                   f"{int(js['_limite_espera_s'])} s.", js["_limite_espera_s"])

    def ler_json(self, caminho):
        dados, sha = self.ler(caminho)
        if dados is None:
            return None, None
        try:
            return json.loads(dados.decode("utf-8-sig")), sha
        except json.JSONDecodeError:
            return None, sha

    def gravar(self, caminho, conteudo: bytes, mensagem: str, tentativas: int = 4):
        """Cria/atualiza o arquivo; relê o sha e repete em 409/422 (conflito)."""
        for i in range(tentativas):
            _, sha = self.ler(caminho)
            corpo = {"message": mensagem, "branch": self.branch,
                     "content": base64.b64encode(conteudo).decode("ascii")}
            if sha:
                corpo["sha"] = sha
            st, js = self._req("PUT", caminho, corpo)
            if st in (200, 201):
                return js
            if st in (409, 422) and i < tentativas - 1:
                log.warning("Conflito (%s) ao gravar %s; tentando de novo (%d).", st, caminho, i + 1)
                time.sleep(1 + i)
                continue
            if st == 401:
                raise ErroGitHub("GitHub recusou o token (401).")
            self._checa_limite(st, js)
            if st == 403 or st == 404:
                raise ErroGitHub(f"Sem permissão de escrita em {self.repo} ({st}). O token precisa de 'Contents: read and write'.")
            raise ErroGitHub(f"GitHub respondeu {st} ao gravar {caminho}: {js.get('message', '')}")

    def gravar_json(self, caminho, obj, mensagem):
        return self.gravar(caminho, json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8"), mensagem)

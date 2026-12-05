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
        if st != 200:
            raise ErroGitHub(f"GitHub respondeu {st} ao ler {caminho}: {js.get('message', '')}")
        return base64.b64decode(js.get("content", "")), js.get("sha")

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
            if st == 403 or st == 404:
                raise ErroGitHub(f"Sem permissão de escrita em {self.repo} ({st}). O token precisa de 'Contents: read and write'.")
            raise ErroGitHub(f"GitHub respondeu {st} ao gravar {caminho}: {js.get('message', '')}")

    def gravar_json(self, caminho, obj, mensagem):
        return self.gravar(caminho, json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8"), mensagem)

"""Painel (site/): CSP, link da equipe, toast sem HTML, CSV seguro, service worker e worker. Usa o node quando existe."""
import base64
import hashlib
import json
import re
import shutil
import subprocess
import sys

import pytest

from conftest import RAIZ

SITE = RAIZ / "site"
NODE = shutil.which("node")
sys.path.insert(0, str(RAIZ / "pipeline"))
import processar  # noqa: E402


def _node(js: str):
    r = subprocess.run([NODE, "-e", js], capture_output=True, text=True, encoding="utf-8", timeout=30)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def _html(p):
    return p.read_text("utf-8").replace("\r\n", "\n")


def _csp(html):
    return re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)"', html).group(1)


def test_csp_no_index_e_hash_do_script_inline():
    html = _html(SITE / "index.html")
    csp = _csp(html)
    corpo = re.search(r"<script>(.*?)</script>", html, re.S).group(1)
    h = base64.b64encode(hashlib.sha256(corpo.encode("utf-8")).digest()).decode()
    assert f"'sha256-{h}'" in csp, "o script inline do tema mudou: atualize o hash da CSP no index.html"
    assert "'unsafe-inline'" not in csp.split("style-src")[0]                 # nenhum script inline liberado
    for dominio in ("https://cdn.jsdelivr.net", "https://api.github.com", "https://raw.githubusercontent.com"):
        assert dominio in csp
    assert "object-src 'none'" in csp and "worker-src 'self' blob:" in csp
    assert len(re.findall(r"<script(?![^>]*\bsrc=)[^>]*>", html)) == 1        # só o do tema é inline


def test_site_montado_mantem_o_hash_da_csp(tmp_path):
    processar.build_site(tmp_path / "s", tmp_path / "d")
    html = _html(tmp_path / "s" / "index.html")
    corpo = re.search(r"<script>(.*?)</script>", html, re.S).group(1)
    h = base64.b64encode(hashlib.sha256(corpo.encode("utf-8")).digest()).decode()
    assert f"'sha256-{h}'" in _csp(html)
    assert b"\r\n" not in (tmp_path / "s" / "index.html").read_bytes()
    assert re.search(r'src="assets/app\.js\?v=[0-9a-f]{12}"', html)


def test_toast_nao_usa_innerhtml_com_texto_externo():
    js = (SITE / "assets" / "app.js").read_text("utf-8")
    corpo = js[js.index("function toast("): js.index("// ====", js.index("function toast("))]
    assert "innerHTML" not in corpo and "textContent" in corpo
    assert "#toast\").innerHTML" not in js


def test_worker_nao_guarda_promessa_rejeitada():
    js = (SITE / "assets" / "worker.js").read_text("utf-8")
    assert "pronto ??=" not in js and "openpyxlPronto ??=" not in js
    assert "pronto = null" in js and "openpyxlPronto = null" in js


def test_service_worker_versao_por_hash_e_revalidacao():
    sw = (SITE / "sw.js").read_text("utf-8")
    assert "__VERSAO__" in sw and "Date" not in sw                            # carimbada pelo build, nunca por data
    assert 'cache: "no-cache"' in sw
    assert "?v=${VERSAO}" in sw


@pytest.mark.skipif(not NODE, reason="node não instalado")
def test_link_da_equipe_so_vale_para_o_repositorio_do_site():
    js = f"""
const E = require({json.dumps(str(SITE / "assets" / "equipe.js"))});
const tok = "A".repeat(30);
const mk = (repo) => E.codificar({{ repo, token: tok }});
const r = (p, esp) => E.decodificar(p, esp);
console.log(JSON.stringify({{
  mesmo: r(mk("dono/painel"), "dono/painel").ok,
  caixa: r(mk("Dono/Painel"), "dono/painel").ok,
  outro: r(mk("atacante/painel"), "dono/painel"),
  semOrigem: r(mk("dono/painel"), "").ok,
  semArg: r(mk("dono/painel")).ok,
}}));
"""
    r = _node(js)
    assert r["mesmo"] and r["caixa"] and r["semArg"]
    assert not r["outro"]["ok"] and "outro repositório" in r["outro"]["erro"]
    assert "A" * 30 not in r["outro"]["erro"]                                 # nunca devolve o token
    assert not r["semOrigem"]                                                 # fora do GitHub Pages, nada é aceito


@pytest.mark.skipif(not NODE, reason="node não instalado")
def test_csv_neutraliza_formula_e_preserva_numero():
    js_app = (SITE / "assets" / "app.js").read_text("utf-8")
    ini = js_app.index("const NUM_PURO")
    fim = js_app.index("function baixaCsv")
    js = js_app[ini:fim] + """
const e = ["=1+1", "+cmd|' /C calc'!A1", "-2+3", "@SUM(A1)", "\\tTAB", "\\rCR", "-3,5", "12", "texto", "", null, "=HYPERLINK(\\"x\\")"];
console.log(JSON.stringify(e.map(celulaSegura)));
"""
    out = _node(js)
    assert out[0] == "'=1+1" and out[1].startswith("'+cmd") and out[2] == "'-2+3" and out[3] == "'@SUM(A1)"
    assert out[4] == "'\tTAB" and out[5] == "'\rCR"
    assert out[6] == "-3,5" and out[7] == "12" and out[8] == "texto" and out[9] == "" and out[10] == ""
    assert out[11].startswith("'=HYPERLINK")
    # todo CSV baixado pelo painel passa por baixaCsv (que usa celulaSegura)
    assert "celulaSegura(v)" in js_app[fim: fim + 400]


def test_aguardar_publicacao_compara_com_o_nome_saneado_do_envio():
    js = (SITE / "assets" / "app.js").read_text("utf-8")
    assert "sapNomes.map(nomeSeguro)" in js and "nomeSeguro(nome)" in js
    assert "lsDel(\"cockpit-token\")" not in js                               # o diálogo SAP não apaga o token da equipe


def test_fetch_de_dados_fura_o_cache_do_cdn_e_sw_guarda_sem_query():
    import re
    for arq in ("app.js", "worker.js"):
        js = (SITE / "assets" / arq).read_text("utf-8")
        for m in re.finditer(r'fetch\((\S*data/[^,]*),', js):
            assert "?t=${Date.now()}" in m.group(1), f"{arq}: {m.group(1)}"
    app = (SITE / "assets" / "app.js").read_text("utf-8")
    assert "data/versao.json?t=" in app and "setInterval(checaVersao, VERSAO_INTERVALO_MS)" in app
    assert "base_parcial" not in app and "sanidade_base" not in app
    sw = (SITE / "sw.js").read_text("utf-8")
    assert "cache.put(chave," in sw and "cache.match(chave)" in sw


def test_envio_grava_bases_no_branch_dados_e_marcador_em_main():
    """Bases vão para `dados`; depois UM PUT do marcador em main (só main pode publicar no ambiente github-pages),
    que dispara a Action no contexto de main. Corrida no sha (409/422) => busca de novo, até 3 vezes."""
    js = (SITE / "assets" / "app.js").read_text("utf-8")
    assert "cockpit-logistico/data/entrada/" in js and 'BRANCH_DADOS = "dados"' in js
    assert "?ref=${branch}" in js and "sha, branch })" in js                  # GET e PUT no mesmo branch (gravaNoGitHub)
    assert "branch: BRANCH_DADOS" in js
    assert "cockpit-logistico/data/fila/ultimo_envio.json" in js
    assert "branch: BRANCH_CODIGO" in js and 'BRANCH_CODIGO = "main"' in js
    assert "[409, 422].includes(" in js
    i_bases = js.index("for (const x of lista) await enviaAoGitHub(")
    i_marca = js.index("await marcaFila(", i_bases)
    assert i_marca > i_bases                                                   # marcador só depois de todas as bases


def test_envio_repete_em_conflito_de_sha_e_avisa_branch_de_dados_ausente():
    """Bases e marcador usam o mesmo laço GET-sha + PUT com nova tentativa em 409/422 (até 3x); 404 com token
    válido = o branch `dados` ainda não existe (mensagem própria, não a de falta de escrita)."""
    js = (SITE / "assets" / "app.js").read_text("utf-8")
    ini = js.index("async function enviaAoGitHub(")
    envia = js[ini:js.index("\n}\n", ini)]
    ini = js.index("async function marcaFila(")
    marca = js[ini:js.index("\n}\n", ini)]
    assert "gravaNoGitHub(" in envia and "gravaNoGitHub(" in marca
    assert "[409, 422].includes(" not in envia and "[409, 422].includes(" not in marca   # só no helper
    assert js.count("[409, 422].includes(") == 1
    assert "O branch de dados ainda não existe no repositório. Avise quem administra o Cockpit." in envia
    assert "validaTokenRepo(" in envia


def test_open_graph():
    """Link compartilhado (WhatsApp/Teams/LinkedIn) mostra a Visão gerencial: metatags OG + imagem 1200x630 < 300 KB."""
    html = (SITE / "index.html").read_text("utf-8")

    def meta(attr, nome):
        m = re.search(r'<meta\s+%s="%s"\s+content="([^"]*)"' % (attr, re.escape(nome)), html)
        assert m, f"falta <meta {attr}={nome}>"
        return m.group(1)

    assert meta("property", "og:title") and meta("property", "og:description")
    assert meta("property", "og:image") == "https://ninowwwup.github.io/cockpit-logistico/og/cockpit-og.jpg"
    assert meta("property", "og:image:width") == "1200"
    assert meta("property", "og:image:height") == "630"
    assert meta("property", "og:url").startswith("https://ninowwwup.github.io/cockpit-logistico/")
    assert meta("property", "og:type") == "website"
    assert meta("property", "og:locale") == "pt_BR"
    assert meta("name", "twitter:card") == "summary_large_image"

    img = SITE / "og" / "cockpit-og.jpg"
    assert img.exists() and img.stat().st_size < 300 * 1024
    b = img.read_bytes()
    assert b[:2] == b"\xff\xd8"
    i = 2
    while i < len(b):   # percorre os segmentos até o SOFn (altura, largura)
        assert b[i] == 0xFF
        mk = b[i + 1]
        n = int.from_bytes(b[i + 2:i + 4], "big")
        if mk in (0xC0, 0xC1, 0xC2):
            assert (int.from_bytes(b[i + 7:i + 9], "big"), int.from_bytes(b[i + 5:i + 7], "big")) == (1200, 630)
            break
        i += 2 + n
    else:
        raise AssertionError("JPEG sem SOF")


def test_pagina_dashboard():
    pg = SITE / "dashboard" / "index.html"
    html = _html(pg)
    assert 'name="robots" content="noindex' in html
    assert '<meta property="og:title" content="Cockpit Logístico · Acompanhamento Geral">' in html
    assert "../data/painel_diretoria.json" in (SITE / "assets" / "dashboard.js").read_text("utf-8") + html
    for proibido in ("Plano de ação", "Importar base", "Publicar", "../index.html", "../#", 'href="../"', "dashboard.json"):
        assert proibido not in html, proibido
    assert "dashboard.json" not in (SITE / "assets" / "dashboard.js").read_text("utf-8").replace("painel_diretoria.json", "")
    csp = _csp(html)
    corpo = re.search(r"<script>(.*?)</script>", html, re.S).group(1)
    h = base64.b64encode(hashlib.sha256(corpo.encode("utf-8")).digest()).decode()
    assert f"'sha256-{h}'" in csp and "'unsafe-inline'" not in csp.split("style-src")[0]
    assert len(re.findall(r"<script(?![^>]*\bsrc=)[^>]*>", html)) == 1


def test_site_montado_carimba_assets_do_dashboard(tmp_path):
    processar.build_site(tmp_path / "s", tmp_path / "d")
    html = _html(tmp_path / "s" / "dashboard" / "index.html")
    for a in ("app.css", "pivot.js", "dashboard.js"):
        assert re.search(rf'(?:src|href)="../assets/{re.escape(a)}\?v=[0-9a-f]{{12}}"', html), a
    corpo = re.search(r"<script>(.*?)</script>", html, re.S).group(1)
    h = base64.b64encode(hashlib.sha256(corpo.encode("utf-8")).digest()).decode()
    assert f"'sha256-{h}'" in _csp(html) and b"\r\n" not in (tmp_path / "s" / "dashboard" / "index.html").read_bytes()

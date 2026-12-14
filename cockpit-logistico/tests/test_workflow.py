"""O workflow de publicação: concorrência, porta de testes, reprocesso por hash e dados no branch `dados`
(commit órfão com --force-with-lease e nova tentativa)."""
import sys

import pytest

from conftest import RAIZ

WORKFLOW = RAIZ.parent / ".github" / "workflows" / "publicar.yml"
SETUP = RAIZ / "setup" / "publicar.yml"
sys.path.insert(0, str(RAIZ / "setup"))
import gerar_publicar  # noqa: E402


def _texto(p):
    return p.read_text("utf-8")


def test_setup_publicar_e_gerado_do_workflow_principal():
    assert _texto(SETUP) == gerar_publicar.gerar(_texto(WORKFLOW)), \
        "setup/publicar.yml desatualizado: rode  py -3 cockpit-logistico/setup/gerar_publicar.py"


@pytest.mark.parametrize("arq", [WORKFLOW, SETUP])
def test_yaml_valido_e_com_as_garantias(arq):
    yaml = pytest.importorskip("yaml")
    wf = yaml.safe_load(_texto(arq))
    assert wf["concurrency"]["group"] and wf["concurrency"]["cancel-in-progress"] is False
    passos = wf["jobs"]["processar"]["steps"]
    checkout = next(p for p in passos if str(p.get("uses", "")).startswith("actions/checkout"))
    assert checkout["with"]["ref"] == "main"
    nomes = [p.get("name", p.get("run", "")) for p in passos]
    i_teste = next(i for i, p in enumerate(passos) if "pytest" in p.get("run", ""))
    i_proc = next(i for i, p in enumerate(passos) if "processar.py" in p.get("run", ""))
    assert i_teste < i_proc, nomes                       # testes antes de processar/publicar


@pytest.mark.parametrize("arq", [WORKFLOW, SETUP])
def test_reprocesso_por_hash_e_dados_com_lease_e_tentativas(arq):
    t = _texto(arq)
    assert "--reprocessar-se-mudou" in t and "HEAD~1" not in t          # nada de git diff do último commit
    assert "for tentativa in 1 2 3" in t and "git fetch" in t
    linhas = [l.strip() for l in t.splitlines()]
    assert any(l.startswith("processar() {") for l in linhas)
    assert linhas.count("processar") >= 1                                # dentro do laço: refaz a cada tentativa
    # dados no branch `dados`: commit órfão (sem pai), push forçado só se ninguém mexeu desde a leitura
    assert "git commit-tree" in t and " -p " not in t.split("git commit-tree", 1)[1].splitlines()[0]
    assert '--force-with-lease=dados:$BASE_SHA' in t or '--force-with-lease=dados:${BASE_SHA}' in t
    assert "refs/heads/dados" in t and "origin/main" not in t and "git push origin HEAD:main" not in t
    assert "GIT_INDEX_FILE" in t                                         # índice temporário (não mexe no de main)
    assert ":(exclude)" in t and "data/entrada" in t                     # entrada não vai para o branch dados
    # o GitHub lê o workflow do commit enviado: sem a cópia em `dados`, o upload do painel não dispararia nada
    add = next(l for l in t.splitlines() if "GIT_INDEX_FILE" in l and " add " in l)
    assert ".github/workflows" in add and "data" in add


def _on(wf):
    return wf.get("on", wf.get(True))                                   # PyYAML lê a chave `on` como True


@pytest.mark.parametrize("arq", [WORKFLOW, SETUP])
def test_gatilho_em_main_e_no_upload_do_branch_dados(arq):
    yaml = pytest.importorskip("yaml")
    on = _on(yaml.safe_load(_texto(arq)))
    assert set(on["push"]["branches"]) == {"main", "dados"}
    entrada = "cockpit-logistico/data/entrada/**" if arq == WORKFLOW else "data/entrada/**"
    assert entrada in on["push"]["paths"]
    assert "workflow_dispatch" in on


def test_monorepo_nao_traz_mais_entrada_da_raiz():
    t = _texto(WORKFLOW)
    assert "git mv" not in t and '"data/entrada/**"' not in t          # uploads vão direto para o branch dados

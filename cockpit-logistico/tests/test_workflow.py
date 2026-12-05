"""O workflow de publicação: concorrência, porta de testes, reprocesso por hash e push com nova tentativa."""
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
def test_reprocesso_por_hash_e_push_com_tentativas(arq):
    t = _texto(arq)
    assert "--reprocessar-se-mudou" in t and "HEAD~1" not in t          # nada de git diff do último commit
    assert "for tentativa in 1 2 3" in t and "git fetch" in t and "git rebase origin/main" in t
    linhas = [l.strip() for l in t.splitlines()]
    assert any(l.startswith("processar() {") for l in linhas)
    assert linhas.count("processar") >= 2                                # uma vez e de novo no conflito
    assert "git reset --hard origin/main" in t                          # conflito em gerado: reprocessa na ponta nova

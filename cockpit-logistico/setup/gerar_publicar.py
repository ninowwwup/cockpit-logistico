"""Gera setup/publicar.yml (repositório só do projeto) a partir de .github/workflows/publicar.yml (monorepo).

    py -3 setup/gerar_publicar.py          # reescreve setup/publicar.yml
    py -3 setup/gerar_publicar.py --conferir   # só confere (sai 1 se estiver desatualizado)

Regras: a 1ª linha avisa que a variante não recebe envio de base do painel; linhas marcadas com '# [monorepo]' somem; o prefixo 'cockpit-logistico/' sai dos caminhos e o
'working-directory: cockpit-logistico' vira '.'. Um teste confere que o arquivo gerado está em dia.
"""
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
ORIGEM = AQUI.parents[1] / ".github" / "workflows" / "publicar.yml"
DESTINO = AQUI / "publicar.yml"


AVISO = ("# AVISO: variante sem suporte a envio de base pelo painel (o painel grava em cockpit-logistico/data/entrada "
         "do branch dados e o marcador em cockpit-logistico/data/fila de main, caminhos do monorepo). Só referência.")


def gerar(texto: str) -> str:
    saida = [AVISO]
    for linha in texto.splitlines():
        if "# [monorepo]" in linha:
            continue
        linha = linha.replace("working-directory: cockpit-logistico", "working-directory: .")
        saida.append(linha.replace("cockpit-logistico/", ""))
    return "\n".join(saida) + "\n"


if __name__ == "__main__":
    novo = gerar(ORIGEM.read_text("utf-8"))
    if "--conferir" in sys.argv:
        sys.exit(0 if DESTINO.read_text("utf-8") == novo else 1)
    DESTINO.write_text(novo, "utf-8", newline="\n")
    print(f"OK: {DESTINO} gerado a partir de {ORIGEM}")

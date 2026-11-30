"""
Gera os ícones PNG do app (PWA, iPhone, favicon) a partir dos SVGs de site/icons,
usando o Google Chrome em modo headless (já vem instalado nos runners do GitHub).
Se o Chrome não existir, o site continua funcionando com os ícones SVG.
"""
from __future__ import annotations

import shutil
import subprocess
import tempfile
from pathlib import Path

ICONES = [
    # (svg de origem, arquivo gerado, tamanho)
    ("logo.svg", "icon-192.png", 192),
    ("logo.svg", "icon-512.png", 512),
    ("maskable.svg", "maskable-192.png", 192),
    ("maskable.svg", "maskable-512.png", 512),
    ("maskable.svg", "apple-touch-icon.png", 180),   # iOS aplica os cantos sozinho
    ("favicon.svg", "favicon-32.png", 32),
]


def _chrome() -> str | None:
    for nome in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser"):
        caminho = shutil.which(nome)
        if caminho:
            return caminho
    return None


def gerar(pasta_icones: Path) -> list[str]:
    chrome = _chrome()
    if not chrome:
        print("⚠ Chrome não encontrado: ícones PNG não gerados (o app usa os SVG).")
        return []
    feitos = []
    with tempfile.TemporaryDirectory() as tmp:
        for origem, destino, tam in ICONES:
            svg = (pasta_icones / origem).read_text(encoding="utf-8")
            html = Path(tmp) / f"{destino}.html"
            html.write_text(
                "<!DOCTYPE html><html><body style='margin:0;background:transparent'>"
                f"<style>svg{{width:{tam}px;height:{tam}px;display:block}}</style>{svg}</body></html>",
                encoding="utf-8",
            )
            saida = pasta_icones / destino
            cmd = [chrome, "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
                   "--default-background-color=00000000", f"--window-size={tam},{tam}",
                   f"--screenshot={saida}", html.as_uri()]
            try:
                subprocess.run(cmd, check=True, capture_output=True, timeout=60)
                feitos.append(destino)
            except Exception as e:  # noqa: BLE001
                print(f"⚠ não foi possível gerar {destino}: {e}")
    if feitos:
        print(f"✔ ícones gerados: {', '.join(feitos)}")
    return feitos


if __name__ == "__main__":
    import sys
    gerar(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "site" / "icons")

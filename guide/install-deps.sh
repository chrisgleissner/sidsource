#!/usr/bin/env bash
# The toolchain of the User's Guide on Ubuntu or Debian: the same list on a contributor's machine and in CI.
set -euo pipefail

PACKAGES=(
  texlive-latex-base         # lualatex, graphicx, longtable, array, colortbl, hyperref
  texlive-latex-recommended  # memoir, microtype, xcolor, caption, booktabs, fancyvrb, eso-pic, fontspec
  texlive-latex-extra        # tcolorbox, enumitem, etoolbox
  texlive-pictures           # tikz, which draws the figures
  texlive-luatex             # luaotfload, without which lualatex cannot load the fonts
  poppler-utils              # pdfinfo and pdffonts, which CI checks the PDF with
)

PANDOC_VERSION=3.7.0.2
PANDOC_BIN="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/latex/bin/pandoc"

SUDO=""
if [ "$(id -u)" -ne 0 ]; then SUDO="sudo"; fi

if [ ! -x "$PANDOC_BIN" ]; then
  tmp="$(mktemp -d)"
  curl --fail --silent --show-error --location --retry 3 -o "$tmp/pandoc.tar.gz" \
    "https://github.com/jgm/pandoc/releases/download/$PANDOC_VERSION/pandoc-$PANDOC_VERSION-linux-amd64.tar.gz"
  tar -xzf "$tmp/pandoc.tar.gz" -C "$tmp"
  mkdir -p "$(dirname "$PANDOC_BIN")"
  install -m 0755 "$tmp/pandoc-$PANDOC_VERSION/bin/pandoc" "$PANDOC_BIN"
fi

$SUDO apt-get update -qq -o Acquire::Retries=3
DEBIAN_FRONTEND=noninteractive $SUDO apt-get install -y --no-install-recommends -o Acquire::Retries=3 "${PACKAGES[@]}"

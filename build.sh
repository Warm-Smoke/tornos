#!/usr/bin/env bash
# Builds Warm Smoke Tornos for Linux and/or Windows (cross-compiled from Linux).
#
#   ./build.sh            — asks which platform to build
#   ./build.sh linux      — Linux only
#   ./build.sh windows    — Windows only (.exe)
#   ./build.sh all        — both
#
# The results go to release/.

set -euo pipefail

# ───────────── SETTINGS ─────────────
NAME="tornos"
OUT_DIR="release"
WIN_TARGET="x86_64-pc-windows-msvc"
# ────────────────────────────────────────

cd "$(dirname "$0")"

# colors only when writing to a terminal
if [[ -t 1 ]]; then
  B=$'\e[1m' DIM=$'\e[2m' RED=$'\e[31m' GRN=$'\e[32m' YEL=$'\e[33m' R=$'\e[0m'
else
  B="" DIM="" RED="" GRN="" YEL="" R=""
fi

say()  { printf '\n%s\n' "${B}▸ $*${R}"; }
ok()   { printf '\n%s\n' "${GRN}✓ $*${R}"; }
warn() { printf '\n%s\n' "${YEL}! $*${R}"; }
die()  { printf '\n%s\n' "${RED}✗ $*${R}" >&2; exit 1; }

VERSION=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' meta.json | head -1)
[[ -n "$VERSION" ]] || die "Could not read the version from meta.json"

# ───────────── platform choice ─────────────

# the menu goes to stderr: this function's stdout is the answer that $(choose) captures
choose() {
  {
    printf '%s\n\n' "${B}Warm Smoke Tornos ${VERSION}${R} — what to build?"
    printf '  %s\n' "1) Linux" "2) Windows (.exe, cross-compiled)" "3) Both"
    printf '\n'
  } >&2
  local answer
  read -rp "Choice [1-3, Enter = 3]: " answer
  case "${answer:-3}" in
    1) echo linux ;;
    2) echo windows ;;
    3) echo all ;;
    *) die "No such option: $answer" ;;
  esac
}

PLATFORM="${1:-}"
[[ -n "$PLATFORM" ]] || PLATFORM=$(choose)
case "$PLATFORM" in
  linux | windows | all) ;;
  *) die "Unknown platform \"$PLATFORM\". Use: linux, windows, all" ;;
esac

# ───────────── checks ─────────────

need() {
  command -v "$1" >/dev/null 2>&1 || die "\"$1\" not found. $2"
}

need pnpm  "Install Node.js and pnpm."
need cargo "Install Rust: https://rustup.rs"
need cmake "Needed for tree-sitter/wasmtime (on Arch: sudo pacman -S cmake)."

if [[ "$PLATFORM" != linux ]]; then
  need cargo-xwin "Install it: cargo install --locked cargo-xwin"
  for tool in clang lld-link llvm-lib; do
    need "$tool" "Install clang, lld and llvm (on Arch: sudo pacman -S --needed clang lld llvm)."
  done
  if ! rustup target list --installed 2>/dev/null | grep -qx "$WIN_TARGET"; then
    say "Adding Rust target $WIN_TARGET"
    rustup target add "$WIN_TARGET"
  fi
fi

if [[ ! -d node_modules ]]; then
  say "Installing JS dependencies"
  pnpm install --frozen-lockfile
fi

mkdir -p "$OUT_DIR"
BUILT=()

# ───────────── build ─────────────

build_linux() {
  say "Linux: building the release"
  pnpm tauri build
  local out="$OUT_DIR/$NAME-$VERSION-linux-x86_64"
  cp "src-tauri/target/release/$NAME" "$out"
  chmod +x "$out"
  BUILT+=("$out")

  # packages next to the binaries
  local bundle="src-tauri/target/release/bundle" f
  for f in "$bundle"/deb/*.deb "$bundle"/rpm/*.rpm; do
    [[ -e "$f" ]] || continue
    cp "$f" "$OUT_DIR/"
    BUILT+=("$OUT_DIR/$(basename "$f")")
  done

  # for pacman Tauri gives only PKGBUILD + .SRCINFO + .tar.gz; the package itself comes from makepkg
  if command -v makepkg >/dev/null 2>&1; then
    say "Linux: building the pacman package"
    (cd "$bundle/pacman" && makepkg -sf)
    for f in "$bundle"/pacman/*.pkg.tar.zst; do
      [[ -e "$f" ]] || continue
      cp "$f" "$OUT_DIR/"
      BUILT+=("$OUT_DIR/$(basename "$f")")
    done
  else
    warn "makepkg not found — no pacman package (PKGBUILD: $bundle/pacman/)"
  fi
}

build_windows() {
  say "Windows: cross-compiling with cargo-xwin ${DIM}(the first run downloads the Windows SDK, ~1 GB)${R}"
  # --no-bundle: the installer (NSIS/MSI) can't be built on Linux, so just the .exe
  pnpm tauri build --runner cargo-xwin --target "$WIN_TARGET" --no-bundle
  local out="$OUT_DIR/$NAME-$VERSION-windows-x86_64.exe"
  cp "src-tauri/target/$WIN_TARGET/release/$NAME.exe" "$out"
  BUILT+=("$out")
}

START=$SECONDS
case "$PLATFORM" in
  linux)   build_linux ;;
  windows) build_windows ;;
  all)     build_linux; build_windows ;;
esac

# ───────────── summary ─────────────

printf '\n'
ok "Done in $(( (SECONDS - START) / 60 )) min $(( (SECONDS - START) % 60 )) s:"
for f in "${BUILT[@]}"; do
  printf '   %s  %s\n' "$(du -h "$f" | cut -f1)" "$f"
done
if [[ "$PLATFORM" != linux ]]; then
  warn "The Windows version needs WebView2 (Windows 10/11 already has it)."
fi

#!/usr/bin/env bash
# Збірка Warm Smoke Tornos під Linux і/або Windows (крос-збірка з Linux).
#
#   ./build.sh            — спитає, під яку платформу збирати
#   ./build.sh linux      — лише Linux
#   ./build.sh windows    — лише Windows (.exe)
#   ./build.sh all        — обидві
#
# Готові файли з'являються в release/.

set -euo pipefail

# ───────────── НАЛАШТУВАННЯ ─────────────
NAME="tornos"
OUT_DIR="release"
WIN_TARGET="x86_64-pc-windows-msvc"
# ────────────────────────────────────────

cd "$(dirname "$0")"

# кольори, лише якщо пишемо в термінал
if [[ -t 1 ]]; then
  B=$'\e[1m' DIM=$'\e[2m' RED=$'\e[31m' GRN=$'\e[32m' YEL=$'\e[33m' R=$'\e[0m'
else
  B="" DIM="" RED="" GRN="" YEL="" R=""
fi

say()  { printf '%s\n' "${B}▸ $*${R}"; }
ok()   { printf '%s\n' "${GRN}✓ $*${R}"; }
warn() { printf '%s\n' "${YEL}! $*${R}"; }
die()  { printf '%s\n' "${RED}✗ $*${R}" >&2; exit 1; }

VERSION=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' src-tauri/tauri.conf.json | head -1)
[[ -n "$VERSION" ]] || die "Не вдалося прочитати версію з src-tauri/tauri.conf.json"

# ───────────── вибір платформи ─────────────

# меню йде в stderr: stdout цієї функції — це відповідь, яку забирає $(choose)
choose() {
  {
    printf '%s\n\n' "${B}Warm Smoke Tornos ${VERSION}${R} — під що збирати?"
    printf '  %s\n' "1) Linux" "2) Windows (.exe, крос-збірка)" "3) Обидві"
    printf '\n'
  } >&2
  local answer
  read -rp "Вибір [1-3, Enter = 3]: " answer
  case "${answer:-3}" in
    1) echo linux ;;
    2) echo windows ;;
    3) echo all ;;
    *) die "Нема такого варіанту: $answer" ;;
  esac
}

PLATFORM="${1:-}"
[[ -n "$PLATFORM" ]] || PLATFORM=$(choose)
case "$PLATFORM" in
  linux | windows | all) ;;
  *) die "Невідома платформа «$PLATFORM». Можна: linux, windows, all" ;;
esac

# ───────────── перевірки ─────────────

need() {
  command -v "$1" >/dev/null 2>&1 || die "Не знайдено «$1». $2"
}

need pnpm  "Встановіть Node.js і pnpm."
need cargo "Встановіть Rust: https://rustup.rs"
need cmake "Потрібен для tree-sitter/wasmtime (на Arch: sudo pacman -S cmake)."

if [[ "$PLATFORM" != linux ]]; then
  need cargo-xwin "Встановіть: cargo install --locked cargo-xwin"
  for tool in clang lld-link llvm-lib; do
    need "$tool" "Встановіть clang, lld і llvm (на Arch: sudo pacman -S --needed clang lld llvm)."
  done
  if ! rustup target list --installed 2>/dev/null | grep -qx "$WIN_TARGET"; then
    say "Додаю Rust-ціль $WIN_TARGET"
    rustup target add "$WIN_TARGET"
  fi
fi

if [[ ! -d node_modules ]]; then
  say "Ставлю JS-залежності"
  pnpm install --frozen-lockfile
fi

mkdir -p "$OUT_DIR"
BUILT=()

# ───────────── збірка ─────────────

build_linux() {
  say "Linux: збираю реліз"
  pnpm tauri build
  local out="$OUT_DIR/$NAME-$VERSION-linux-x86_64"
  cp "src-tauri/target/release/$NAME" "$out"
  chmod +x "$out"
  BUILT+=("$out")
}

build_windows() {
  say "Windows: крос-збірка через cargo-xwin ${DIM}(перший раз скачає Windows SDK, ~1 ГБ)${R}"
  # --no-bundle: інсталятор (NSIS/MSI) з Linux не збирається, беремо лише .exe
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

# ───────────── підсумок ─────────────

printf '\n'
ok "Готово за $(( (SECONDS - START) / 60 )) хв $(( (SECONDS - START) % 60 )) с:"
for f in "${BUILT[@]}"; do
  printf '   %s  %s\n' "$(du -h "$f" | cut -f1)" "$f"
done
if [[ "$PLATFORM" != windows ]]; then
  warn "Пакет pacman: src-tauri/target/release/bundle/pacman (makepkg -sif)."
fi
if [[ "$PLATFORM" != linux ]]; then
  warn "Windows-версії потрібен WebView2 (на Windows 10/11 він уже є)."
fi

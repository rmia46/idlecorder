#!/usr/bin/env bash
set -euo pipefail

# Idlecorder (QuestAutocompleter + Vencord) Installer for Linux
# Uses official VencordInstallerCli with VENCORD_DEV_INSTALL=1 so custom dist/
# is loaded directly and not overwritten by Vencord auto-updates.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
IDLE_DIR="${IDLE_DIR:-$HOME/.idlecorder}"
DIST_TARGET="$IDLE_DIR/dist"
INSTALLER_DIR="$IDLE_DIR/installer"
INSTALLER_BIN="$INSTALLER_DIR/VencordInstallerCli-linux"
INSTALLER_URL="https://github.com/Vencord/Installer/releases/latest/download/VencordInstallerCli-linux"
VENCORD_SRC="${VENCORD_SRC:-$HOME/.vencord}"

log()  { printf "\033[1;34m[Idlecorder]\033[0m %s\n" "$*"; }
ok()   { printf "\033[1;32m[OK]\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m[WARN]\033[0m %s\n" "$*"; }
err()  { printf "\033[1;31m[ERROR]\033[0m %s\n" "$*" >&2; }

find_local_dist() {
    if [[ -d "$SCRIPT_DIR/dist" && -f "$SCRIPT_DIR/dist/renderer.js" ]]; then
        echo "$SCRIPT_DIR/dist"
    elif [[ -d "$ROOT_DIR/dist" && -f "$ROOT_DIR/dist/renderer.js" ]]; then
        echo "$ROOT_DIR/dist"
    else
        echo ""
    fi
}

find_plugin_src() {
    if [[ -d "$SCRIPT_DIR/questAutocompleter" ]]; then
        echo "$SCRIPT_DIR/questAutocompleter"
    elif [[ -d "$ROOT_DIR/questAutocompleter" ]]; then
        echo "$ROOT_DIR/questAutocompleter"
    else
        echo ""
    fi
}

build_from_source() {
    local plugin_src
    plugin_src="$(find_plugin_src)"
    if [[ -z "$plugin_src" ]]; then
        err "Could not find questAutocompleter/ source folder to build."
        exit 1
    fi

    for cmd in git node; do
        if ! command -v "$cmd" >/dev/null 2>&1; then
            err "Missing required tool: $cmd (required for --build mode)."
            exit 1
        fi
    done

    if ! command -v pnpm >/dev/null 2>&1; then
        if command -v corepack >/dev/null 2>&1; then
            log "pnpm not found; enabling via corepack..."
            corepack enable || true
        fi
    fi
    if ! command -v pnpm >/dev/null 2>&1; then
        err "pnpm is required to build from source. Install with: npm install -g pnpm"
        exit 1
    fi

    if [[ ! -d "$VENCORD_SRC/.git" ]]; then
        log "Cloning Vencord into $VENCORD_SRC..."
        git clone --depth 1 https://github.com/Vendicated/Vencord.git "$VENCORD_SRC"
    else
        log "Updating Vencord repo at $VENCORD_SRC..."
        git -C "$VENCORD_SRC" pull --ff-only || warn "Could not fast-forward Vencord; building current checkout."
    fi

    log "Copying QuestAutocompleter plugin into $VENCORD_SRC/src/plugins/questAutocompleter..."
    rm -rf "$VENCORD_SRC/src/plugins/questAutocompleter"
    cp -r "$plugin_src" "$VENCORD_SRC/src/plugins/questAutocompleter"

    log "Installing dependencies and building Vencord..."
    (cd "$VENCORD_SRC" && pnpm install --frozen-lockfile && pnpm build)

    copy_dist "$VENCORD_SRC/dist"
}

copy_dist() {
    local src="$1"
    mkdir -p "$DIST_TARGET"
    rm -rf "$DIST_TARGET"/*
    cp -r "$src"/* "$DIST_TARGET/"
    ok "Installed dist/ to $DIST_TARGET"
}

ensure_dist() {
    local force_build="$1"
    if [[ "$force_build" == "1" ]]; then
        build_from_source
        return
    fi

    local local_dist
    local_dist="$(find_local_dist)"
    if [[ -n "$local_dist" ]]; then
        log "Using prebuilt dist/ from $local_dist (no pnpm required)."
        copy_dist "$local_dist"
    else
        warn "No prebuilt dist/ found next to installer — falling back to building from source."
        build_from_source
    fi
}

ensure_installer_bin() {
    mkdir -p "$INSTALLER_DIR"
    if [[ -x "$INSTALLER_BIN" ]]; then
        return
    fi

    log "Downloading official VencordInstallerCli-linux..."
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL "$INSTALLER_URL" -o "$INSTALLER_BIN"
    elif command -v wget >/dev/null 2>&1; then
        wget -qO "$INSTALLER_BIN" "$INSTALLER_URL"
    else
        err "Neither curl nor wget is installed. Cannot download VencordInstallerCli-linux."
        exit 1
    fi
    chmod +x "$INSTALLER_BIN"
    ok "Downloaded VencordInstallerCli-linux"
}

run_discord_install() {
    ensure_installer_bin
    log "Launching VencordInstallerCli with VENCORD_USER_DATA_DIR=$IDLE_DIR (dev install)..."
    log "Close Discord completely (including system tray) before injecting."
    VENCORD_USER_DATA_DIR="$IDLE_DIR" VENCORD_DEV_INSTALL=1 "$INSTALLER_BIN"
    ok "Done! Start Discord and enable QuestAutocompleter under User Settings -> Vencord -> Plugins."
}

run_discord_uninstall() {
    ensure_installer_bin
    log "Launching VencordInstallerCli to uninject..."
    VENCORD_USER_DATA_DIR="$IDLE_DIR" VENCORD_DEV_INSTALL=1 "$INSTALLER_BIN" -uninstall || \
        VENCORD_USER_DATA_DIR="$IDLE_DIR" VENCORD_DEV_INSTALL=1 "$INSTALLER_BIN"
    ok "Uninstall flow complete."
}

run_vesktop_setup() {
    ok "Prebuilt Vencord dist/ is ready at:"
    printf "\n    %s\n\n" "$DIST_TARGET"
    log "In Vesktop: Settings -> Vesktop Settings -> Custom Vencord Location -> paste the path above and restart."
    warn "Note: PLAY_ON_DESKTOP & STREAM_ON_DESKTOP quest heartbeats require official Discord Desktop."
}

print_help() {
    cat <<EOF
Idlecorder Linux Installer

Usage:
  ./install.sh [options]

Options:
  --install     Copy/build dist/ and inject into official Discord Desktop
  --vesktop     Copy/build dist/ and print Vesktop Custom Vencord Location
  --uninstall   Uninject Vencord from official Discord Desktop
  --build       Force building Vencord from source (requires git, node, pnpm)
  -h, --help    Show this help message

Environment variables:
  IDLE_DIR      Install directory (default: \$HOME/.idlecorder)
  VENCORD_SRC   Vencord source directory for --build (default: \$HOME/.vencord)
EOF
}

ACTION=""
FORCE_BUILD="0"

while [[ $# -gt 0 ]]; do
    case "$1" in
        --install)   ACTION="install" ;;
        --vesktop)   ACTION="vesktop" ;;
        --uninstall) ACTION="uninstall" ;;
        --build)     FORCE_BUILD="1" ;;
        -h|--help)   print_help; exit 0 ;;
        *) err "Unknown option: $1"; print_help; exit 1 ;;
    esac
    shift
done

if [[ -z "$ACTION" ]]; then
    echo "=========================================="
    echo "       Idlecorder Installer (Linux)       "
    echo "=========================================="
    echo "1) Install / Update on Official Discord Desktop (Recommended)"
    echo "2) Prepare dist/ for Vesktop"
    echo "3) Rebuild from source & Install on Discord Desktop"
    echo "4) Uninstall / Uninject from Discord Desktop"
    echo "5) Quit"
    echo ""
    read -rp "Choose an option [1-5]: " choice
    case "$choice" in
        1) ACTION="install" ;;
        2) ACTION="vesktop" ;;
        3) ACTION="install"; FORCE_BUILD="1" ;;
        4) ACTION="uninstall" ;;
        5) exit 0 ;;
        *) err "Invalid selection."; exit 1 ;;
    esac
fi

case "$ACTION" in
    install)
        ensure_dist "$FORCE_BUILD"
        run_discord_install
        ;;
    vesktop)
        ensure_dist "$FORCE_BUILD"
        run_vesktop_setup
        ;;
    uninstall)
        run_discord_uninstall
        ;;
esac

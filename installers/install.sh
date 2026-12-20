#!/usr/bin/env bash
set -euo pipefail

# Idlecorder One-Step Installer for Linux
# Downloads the latest release bundle (or uses local dist/), injects Vencord
# with VENCORD_DEV_INSTALL=1, auto-enables Idlecorder, and relaunches Discord.

REPO="rmia46/idlecorder"
IDLE_DIR="${IDLE_DIR:-$HOME/.idlecorder}"
DIST_TARGET="$IDLE_DIR/dist"
INSTALLER_DIR="$IDLE_DIR/installer"
INSTALLER_BIN="$INSTALLER_DIR/VencordInstallerCli-linux"
INSTALLER_URL="https://github.com/Vencord/Installer/releases/latest/download/VencordInstallerCli-linux"
VENCORD_SRC="${VENCORD_SRC:-$HOME/.vencord}"
SETTINGS_DIR="$HOME/.config/Vencord/settings"
SETTINGS_FILE="$SETTINGS_DIR/settings.json"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || echo "")"
ROOT_DIR=""
if [[ -n "$SCRIPT_DIR" ]]; then
    ROOT_DIR="$(cd "$SCRIPT_DIR/.." 2>/dev/null && pwd || echo "")"
fi

log()  { printf "\033[1;34m[Idlecorder]\033[0m %s\n" "$*"; }
ok()   { printf "\033[1;32m[OK]\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m[WARN]\033[0m %s\n" "$*"; }
err()  { printf "\033[1;31m[ERROR]\033[0m %s\n" "$*" >&2; }

download_file() {
    local url="$1" out="$2"
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL -H "User-Agent: Idlecorder-Installer" "$url" -o "$out"
    elif command -v wget >/dev/null 2>&1; then
        wget -qO "$out" "$url"
    else
        err "Neither curl nor wget is installed."
        exit 1
    fi
}

fetch_text() {
    local url="$1"
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL -H "User-Agent: Idlecorder-Installer" "$url"
    elif command -v wget >/dev/null 2>&1; then
        wget -qO- "$url"
    else
        err "Neither curl nor wget is installed."
        exit 1
    fi
}

find_local_dist() {
    if [[ -n "$SCRIPT_DIR" && -d "$SCRIPT_DIR/dist" && -f "$SCRIPT_DIR/dist/renderer.js" ]]; then
        echo "$SCRIPT_DIR/dist"
    elif [[ -n "$ROOT_DIR" && -d "$ROOT_DIR/dist" && -f "$ROOT_DIR/dist/renderer.js" ]]; then
        echo "$ROOT_DIR/dist"
    else
        echo ""
    fi
}

find_plugin_src() {
    if [[ -n "$SCRIPT_DIR" && -d "$SCRIPT_DIR/idlecorder" ]]; then
        echo "$SCRIPT_DIR/idlecorder"
    elif [[ -n "$ROOT_DIR" && -d "$ROOT_DIR/idlecorder" ]]; then
        echo "$ROOT_DIR/idlecorder"
    else
        echo ""
    fi
}

copy_dist() {
    local src="$1"
    mkdir -p "$DIST_TARGET"
    rm -rf "$DIST_TARGET"/*
    cp -r "$src"/* "$DIST_TARGET/"
    ok "Installed dist/ to $DIST_TARGET"
}

download_latest_release() {
    if ! command -v unzip >/dev/null 2>&1; then
        err "unzip is required to extract the release bundle."
        exit 1
    fi

    log "Fetching latest Idlecorder release from GitHub ($REPO)..."
    local api_json asset_url
    api_json="$(fetch_text "https://api.github.com/repos/$REPO/releases/latest")"
    asset_url="$(printf "%s" "$api_json" | grep -oE '"browser_download_url":[[:space:]]*"[^"]*\.zip"' | head -n1 | sed -E 's/.*"([^"]+)"$/\1/')"

    if [[ -z "$asset_url" ]]; then
        err "No release zip found at https://github.com/$REPO/releases/latest"
        exit 1
    fi

    local tmp_dir
    tmp_dir="$(mktemp -d)"
    trap 'rm -rf "$tmp_dir"' RETURN

    log "Downloading $asset_url..."
    download_file "$asset_url" "$tmp_dir/bundle.zip"
    unzip -q "$tmp_dir/bundle.zip" -d "$tmp_dir/extracted"

    if [[ ! -d "$tmp_dir/extracted/dist" ]]; then
        err "Release bundle did not contain dist/."
        exit 1
    fi

    copy_dist "$tmp_dir/extracted/dist"
}

build_from_source() {
    local plugin_src
    plugin_src="$(find_plugin_src)"
    if [[ -z "$plugin_src" ]]; then
        err "Could not find idlecorder/ source folder to build."
        exit 1
    fi

    for cmd in git node; do
        if ! command -v "$cmd" >/dev/null 2>&1; then
            err "Missing required tool: $cmd (required for --build)."
            exit 1
        fi
    done

    if ! command -v pnpm >/dev/null 2>&1 && command -v corepack >/dev/null 2>&1; then
        corepack enable || true
    fi
    if ! command -v pnpm >/dev/null 2>&1; then
        err "pnpm is required for --build. Install with: npm install -g pnpm"
        exit 1
    fi

    if [[ ! -d "$VENCORD_SRC/.git" ]]; then
        log "Cloning Vencord into $VENCORD_SRC..."
        git clone --depth 1 https://github.com/Vendicated/Vencord.git "$VENCORD_SRC"
    else
        log "Updating Vencord at $VENCORD_SRC..."
        git -C "$VENCORD_SRC" pull --ff-only || warn "Could not fast-forward Vencord; building current checkout."
    fi

    log "Copying Idlecorder plugin into $VENCORD_SRC/src/plugins/idlecorder..."
    rm -rf "$VENCORD_SRC/src/plugins/questAutocompleter" "$VENCORD_SRC/src/plugins/idlecorder"
    cp -r "$plugin_src" "$VENCORD_SRC/src/plugins/idlecorder"

    log "Building Vencord..."
    (cd "$VENCORD_SRC" && pnpm install --frozen-lockfile && pnpm build)
    copy_dist "$VENCORD_SRC/dist"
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
        log "Using local prebuilt dist/ from $local_dist."
        copy_dist "$local_dist"
    else
        download_latest_release
    fi
}

ensure_installer_bin() {
    mkdir -p "$INSTALLER_DIR"
    if [[ -x "$INSTALLER_BIN" ]]; then
        return
    fi
    log "Downloading official VencordInstallerCli-linux..."
    download_file "$INSTALLER_URL" "$INSTALLER_BIN"
    chmod +x "$INSTALLER_BIN"
    ok "Downloaded VencordInstallerCli-linux"
}

enable_plugin_in_settings() {
    mkdir -p "$SETTINGS_DIR"
    if command -v python3 >/dev/null 2>&1; then
        python3 - "$SETTINGS_FILE" <<'PY'
import json, os, sys
path = sys.argv[1]
data = {}
if os.path.exists(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception:
        data = {}
plugins = data.setdefault("plugins", {})
entry = plugins.setdefault("Idlecorder", {})
entry["enabled"] = True
with open(path, "w", encoding="utf-8") as f:
    json.dump(data, f, indent=4)
PY
        ok "Auto-enabled Idlecorder in $SETTINGS_FILE"
    elif command -v node >/dev/null 2>&1; then
        node -e '
const fs = require("fs");
const path = process.argv[1];
let data = {};
try { data = JSON.parse(fs.readFileSync(path, "utf8")); } catch {}
data.plugins = data.plugins || {};
data.plugins.Idlecorder = Object.assign(data.plugins.Idlecorder || {}, { enabled: true });
fs.writeFileSync(path, JSON.stringify(data, null, 4));
' "$SETTINGS_FILE"
        ok "Auto-enabled Idlecorder in $SETTINGS_FILE"
    else
        warn "Could not auto-enable Idlecorder (no python3/node found). Enable it manually under Vencord -> Plugins."
    fi
}

close_discord() {
    if pgrep -xi "discord" >/dev/null 2>&1; then
        log "Closing running Discord instance..."
        pkill -xi "discord" || true
        sleep 2
    fi
}

relaunch_discord() {
    if command -v discord >/dev/null 2>&1; then
        log "Relaunching Discord..."
        nohup discord >/dev/null 2>&1 &
    fi
}

run_discord_install() {
    ensure_installer_bin
    close_discord
    log "Injecting Idlecorder into Official Discord Desktop..."
    if ! VENCORD_USER_DATA_DIR="$IDLE_DIR" VENCORD_DEV_INSTALL=1 "$INSTALLER_BIN" -install -branch stable; then
        warn "Non-interactive install failed — opening interactive installer menu..."
        VENCORD_USER_DATA_DIR="$IDLE_DIR" VENCORD_DEV_INSTALL=1 "$INSTALLER_BIN"
    fi
    enable_plugin_in_settings
    relaunch_discord
    ok "Idlecorder is installed and enabled!"
}

run_discord_uninstall() {
    ensure_installer_bin
    close_discord
    log "Uninjecting from Official Discord Desktop..."
    VENCORD_USER_DATA_DIR="$IDLE_DIR" VENCORD_DEV_INSTALL=1 "$INSTALLER_BIN" -uninstall -branch stable || \
        VENCORD_USER_DATA_DIR="$IDLE_DIR" VENCORD_DEV_INSTALL=1 "$INSTALLER_BIN"
    ok "Uninstall complete."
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

One-line install (uses latest GitHub release):
  curl -fsSL https://raw.githubusercontent.com/$REPO/main/installers/install.sh | bash

Usage:
  ./install.sh [options]

Options:
  --install     Install / update Idlecorder on Official Discord Desktop
  --vesktop     Download/copy dist/ for Vesktop
  --uninstall   Uninject from Official Discord Desktop
  --build       Build from local source instead of downloading release zip
  -h, --help    Show this help message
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
    if [[ -t 0 ]]; then
        echo "=========================================="
        echo "       Idlecorder Installer (Linux)       "
        echo "=========================================="
        echo "1) Install / Update on Official Discord Desktop (Auto)"
        echo "2) Prepare dist/ for Vesktop"
        echo "3) Build from local source & Install"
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
    else
        # Piped via curl | bash -> default to automatic install
        ACTION="install"
    fi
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

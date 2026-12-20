# Idlecorder (`QuestAutocompleter`)

Vencord plugin combining a **Discord Quest Autocompleter** and a realistic **Activity Spoofer** inside a single tabbed settings panel, with dynamic daily limits, 1× silent background video playback, and real-game/voice-channel safety guards.

## ⚠️ Disclaimer

This plugin automates Discord quest and activity signals. Use it at your own risk and make sure you understand Discord's Terms of Service.

I am not responsible for any account actions, flags, or bans that may occur from using this plugin.

## Features

- **Unified Tabbed Panel**: Single window inside Vencord plugin settings with **Quests** (`Unclaimed Queue` / `Claimed`), **Activity Spoof**, **Settings**, and **Activity** (logs + Copy Logs) tabs.
- **Supported Quest Tasks**:
  - `WATCH_VIDEO` (1× real-time silent background playback)
  - `PLAY_ON_DESKTOP` (OS-aware game spoofing; paused if a real game is running; requires official Discord Desktop)
  - `STREAM_ON_DESKTOP` (requires official Discord Desktop + active voice channel)
  - `PLAY_ACTIVITY` (requires active voice channel)
- **Realistic Activity Spoofer**:
  - Search Discord's detectable games (with alias support like `cs2`, `gtav`, `lol`, or App ID) and save favorites reliably via Vencord's settings store.
  - Peak-hours window, weighted session lengths (up to 4h), proportional recovery breaks, daily minute cap, sticky game rotation, and optional VC-only streaming ratio.
  - Direct **Play** button per favorite game and singleton-safe **Stop & Break**.
  - Automatically yields whenever a real game or quest is running.

## Quick Install (Linux & Windows — No `pnpm` Needed)

Download and extract the latest release zip (`idlecorder-v*-vencord-build.zip`), which includes the prebuilt `dist/`, `questAutocompleter/`, and `installers/`.

The installers use the official **VencordInstallerCli** with `VENCORD_DEV_INSTALL=1` so your custom `dist/` is loaded directly and is **not overwritten by Vencord auto-updates**.

### Linux
```bash
chmod +x installers/install.sh
./installers/install.sh
```
Non-interactive flags: `--install`, `--vesktop`, `--uninstall`, `--build` (rebuild from source; requires `git`, `node`, `pnpm`).

### Windows
Double-click **`installers\install.bat`** (or run PowerShell):
```powershell
powershell -ExecutionPolicy Bypass -File .\installers\install.ps1
```
Optional switches: `-Install`, `-Vesktop`, `-Uninstall`, `-Build`.

After installing, start **Official Discord Desktop**, open **User Settings → Vencord → Plugins**, and enable **QuestAutocompleter**.

*(For Vesktop, choose option 2 in the installer and paste the printed `dist/` path into **Vesktop Settings → Custom Vencord Location**. Note that `PLAY_ON_DESKTOP` and `STREAM_ON_DESKTOP` quest heartbeats require official Discord Desktop.)*

## Manual Source Install

Copy `questAutocompleter/` into `Vencord/src/plugins/`, run `pnpm build` and `pnpm inject`, and restart Discord.

## License

GPL-3.0

# Idlecorder

Vencord plugin combining a **Discord Quest Autocompleter** and a realistic **Activity Spoofer** inside a single tabbed settings panel, with dynamic daily limits, 1× silent background video playback, and real-game/voice-channel safety guards.

## ⚠️ Disclaimer

This plugin automates Discord quest and activity signals. Use it at your own risk and make sure you understand Discord's Terms of Service.

I am not responsible for any account actions, flags, or bans that may occur from using this plugin.

## One-Line Install (No `pnpm` or Node.js Needed)

Downloads the latest release bundle, closes Discord, injects Vencord with `VENCORD_DEV_INSTALL=1` (prevents auto-overwrite), auto-enables **Idlecorder**, and relaunches Discord.

### Linux
```bash
curl -fsSL https://raw.githubusercontent.com/rmia46/idlecorder/main/installers/install.sh | bash
```

### Windows (PowerShell)
```powershell
irm https://raw.githubusercontent.com/rmia46/idlecorder/main/installers/install.ps1 | iex
```

*(Alternatively, download the release zip, extract it, and run `./installers/install.sh` on Linux or double-click `installers\install.bat` on Windows. Choose option 2 if you use Vesktop — note that `PLAY_ON_DESKTOP` and `STREAM_ON_DESKTOP` quest heartbeats require official Discord Desktop.)*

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

## Manual Source Install

Copy `idlecorder/` into `Vencord/src/plugins/`, run `pnpm build` and `pnpm inject`, and enable **Idlecorder** in Vencord settings.

## Automated Releases

Pushing a version tag (e.g. `git tag v1.5.0 && git push origin v1.5.0`) triggers [release.yml](.github/workflows/release.yml), which builds Vencord with `idlecorder/`, packages `dist/`, `idlecorder/`, `installers/`, and `README.md`, and publishes the GitHub Release automatically.

## License

GPL-3.0

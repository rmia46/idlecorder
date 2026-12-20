# Idlecorder

A Vencord plugin combining a **Discord Quest Autocompleter** and a realistic **Activity Spoofer** inside a single tabbed settings window — built with dynamic daily limits, 1× silent background video playback, and real-game / voice-channel safety guards.

> **Disclaimer:** Idlecorder automates Discord quest progress and activity presence signals. Use it at your own risk and make sure you understand Discord's Terms of Service. You are responsible for any account actions that may occur.

---

## Quick Install (One-Line — No `pnpm` or Node.js Needed)

The installer downloads the latest release bundle, closes Discord, injects Vencord with `VENCORD_DEV_INSTALL=1` (so Vencord auto-updates won't overwrite your build), auto-enables **Idlecorder**, and relaunches Discord.

### Linux
```bash
curl -fsSL https://raw.githubusercontent.com/rmia46/idlecorder/main/installers/install.sh | bash
```

### Windows (PowerShell)
```powershell
irm https://raw.githubusercontent.com/rmia46/idlecorder/main/installers/install.ps1 | iex
```

### Manual Zip Install
1. Download the latest `idlecorder-v*-vencord-build.zip` from [Releases](https://github.com/rmia46/idlecorder/releases/latest) and extract it.
2. **Linux:** Run `chmod +x installers/install.sh && ./installers/install.sh`
3. **Windows:** Double-click `installers\install.bat` (or run `powershell -ExecutionPolicy Bypass -File .\installers\install.ps1`)
4. Pick option **1** for Official Discord Desktop, or option **2** to prepare `dist/` for Vesktop.

### Uninstall
- **Linux:** `./installers/install.sh --uninstall`
- **Windows:** `.\installers\install.ps1 -Uninstall`

---

## Client Compatibility

| Feature | Official Discord Desktop | Vesktop / Browser (Web) |
| :--- | :---: | :---: |
| `WATCH_VIDEO` | ✅ Supported | ✅ Supported |
| `PLAY_ACTIVITY` *(in VC)* | ✅ Supported | ✅ Supported |
| `PLAY_ON_DESKTOP` | ✅ Supported | ❌ Requires Desktop |
| `STREAM_ON_DESKTOP` | ✅ Supported | ❌ Requires Desktop |
| Activity Spoofer *(Game Time / Variety)* | ✅ Presence + Desktop tracking | ⚠️ Visual status only |

> Desktop game/stream heartbeats rely on Discord Desktop's native `RunningGameStore` loop (`DiscordNative`), which does not exist in Vesktop or browsers.

---

## Features

### Unified Tabbed Panel
Click the gear icon next to **Idlecorder** in **User Settings → Vencord → Plugins** to open everything in one window:
- **Quests:** Split into **Unclaimed Queue** (sorted by Active → Queued → Ready to Claim → Enrolled → Not Enrolled) and **Claimed** sub-tabs, with **Enroll**, **Remove**, **Re-queue**, and **Scan Now** controls.
- **Activity Spoof:** Live status, **Start Now / Stop & Break**, schedule/cap/stream settings, game search, and favorite management with a per-game **Play** button.
- **Settings:** Toggles for auto-accept, task types, daily fetch/quest caps, toast notifications, and console logging.
- **Activity:** Live event log viewer with **Copy Logs**.

### Quest Autocompleter
- **`WATCH_VIDEO`**: Runs at 1× real-time speed silently in the background.
- **`PLAY_ON_DESKTOP`**: OS-aware game spoofing (`win32`, `darwin`, `linux`); automatically defers when a real game is running.
- **`STREAM_ON_DESKTOP`** & **`PLAY_ACTIVITY`**: Automatically defer to the end of the queue if you aren't in a voice channel and resume once you join one.
- **Dynamic Daily Fetching**: Spaces 1–3 quest list fetches across long online sessions and stays silent when disconnected.
- *Intentionally excluded:* `WATCH_VIDEO_ON_MOBILE`, `ACHIEVEMENT_IN_ACTIVITY`, captcha solving, and auto-claiming (to minimize account footprint).

### Realistic Activity Spoofer
- **No OS Process Spawned**: Runs purely in-memory via `RunningGameStore` / `ApplicationStreamingStore` patches and `LOCAL_ACTIVITY_UPDATE` presence broadcasts.
- **Search & Favorites**: Searches Discord's detectable games list with hyphen/punctuation normalization, abbreviation expansion (`cs2`, `csgo`, `gtav`, `lol`, `ow2`, `r6`, `rl`), and direct Application ID lookup. Favorites persist reliably in Vencord's settings store.
- **Human-Like Scheduling**: Configurable peak hours window (supports overnight wrap like `18` to `1`), weighted session durations (up to 4 hours), proportional recovery breaks, daily minute cap, sticky game rotation, and optional VC-only stream ratio.
- **Safety & Priority Guards**: Strictly enforces a single active spoofed game at a time. Automatically pauses whenever you launch a real game or when a quest starts.

---

## Settings Reference

| Setting | Default | Description |
| :--- | :---: | :--- |
| Auto-Accept Quests | `false` | Automatically enroll in supported available quests |
| Max Daily Fetches | `2` (`1–3`) | Maximum quest list fetches per day during online sessions |
| Max Daily Quests | `3` (`0` = ∞) | Maximum quests completed per day |
| Task Toggles | `true` | Enable/disable `WATCH_VIDEO`, `PLAY_ON_DESKTOP`, `STREAM_ON_DESKTOP`, `PLAY_ACTIVITY` |
| Toast Notifications | `true` | Notify on completions, real-game pauses, and VC reminders |
| Console Progress Logging | `true` | Print progress logs to DevTools console |

---

## Manual Build from Source

```bash
git clone https://github.com/Vendicated/Vencord.git
cp -r idlecorder Vencord/src/plugins/idlecorder
cd Vencord
pnpm install --frozen-lockfile
pnpm build
pnpm inject
```

Enable **Idlecorder** under **User Settings → Vencord → Plugins**.

---

## Releases & CI

GitHub Actions ([`.github/workflows/release.yml`](.github/workflows/release.yml)) runs **only** on version tags (`v*`) or manual dispatch — commits to `README.md`, docs, or `main` without a tag do **not** trigger builds or releases.

```bash
git tag -a v1.5.1 -m "Release v1.5.1"
git push origin v1.5.1
```

---

## License

GPL-3.0

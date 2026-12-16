# QuestAutocompleter

Vencord plugin that completes Discord quests with dynamic timing, 1× silent background video playback, and built-in safety guards.

Handles reloads, account switches, and mid-session enabling without breaking.

## ⚠️ Disclaimer

This plugin automates Discord quest progress. Use it at your own risk and make sure you understand Discord's Terms of Service.

I am not responsible for any account actions, flags, or bans that may occur from using this plugin.

## Supported tasks

- `WATCH_VIDEO` (1× real-time silent background playback)
- `PLAY_ON_DESKTOP` (OS-aware game process spoofing; paused if a real game is already running)
- `STREAM_ON_DESKTOP` (requires an active voice channel)
- `PLAY_ACTIVITY` (requires an active voice channel)

Each task type can be toggled individually in plugin settings. Desktop app tasks get skipped on web.

## Setup/Install

Copy the `questAutocompleter` folder (containing `index.tsx`) into `Vencord/src/plugins/`, mimicking the same file structure as other plugins. Rebuild Vencord (`pnpm build`), inject if needed (`pnpm inject`), and enable **QuestAutocompleter** in Vencord settings.

Vencord must be built from source: https://docs.vencord.dev/installing/

## Settings & Safety Features

- **Auto Accept Quests** (default: `false`): Automatically enrolls in available quests when enabled.
- **Max Daily Fetches** (default: `2`, range `1–3`): Dynamically spaces 1–3 quest list fetches across a long online session (persisted per day in `localStorage` so restarts don't trigger extra fetches).
- **Max Daily Quests** (default: `3`, `0` = unlimited): Caps how many quests can be completed per day.
- **Per-Task Toggles**: Independently enable/disable `WATCH_VIDEO`, `PLAY_ON_DESKTOP`, `STREAM_ON_DESKTOP`, and `PLAY_ACTIVITY`.
- **Toast Notifications** (default: `true`): Notifies you when a quest finishes (ready for manual claiming) or when a quest is deferred due to a safety guard (e.g., a real game is already running, or you aren't in a voice channel).
- **Log Progress** (default: `true`): Logs progress to the DevTools console.

## Credit

Quest completion logic based on https://gist.github.com/aamiaa/204cd9d42013ded9faf646fae7f89fbb

## License

GPL-3.0

/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const PLUGIN_VERSION = "1.5.0";
export const REPO_SLUG = "rmia46/idlecorder";

export const SUPPORTED_TASKS = ["WATCH_VIDEO", "PLAY_ON_DESKTOP", "STREAM_ON_DESKTOP", "PLAY_ACTIVITY"] as const;
export type SupportedTask = typeof SUPPORTED_TASKS[number];

export type HostOS = "win32" | "darwin" | "linux";

export type ActivitySpoofMode = "off" | "automated" | "custom";

export type LogLevel = "info" | "ok" | "warn" | "err";
export type LogSource = "Quest" | "Spoof" | "System";

export interface LogEntry {
    time: string;
    level: LogLevel;
    source: LogSource;
    message: string;
}

export interface DailyFetchState {
    date: string;
    count: number;
    lastFetchAt: number;
}

export interface DailyQuestState {
    date: string;
    count: number;
}

export interface ActiveQuestProgress {
    done: number;
    total: number;
    task: string;
}

export interface FavoriteGame {
    id: string;
    name: string;
    executables?: { os: string; name: string; }[];
}

export interface ActivitySpoofConfig {
    mode: ActivitySpoofMode;
    enabled: boolean;
    peakStartHour: number;
    peakEndHour: number;
    minSessionMinutes: number;
    maxSessionMinutes: number;
    dailyMaxMinutes: number;
    streamChancePct: number;
    maxStartDelayMinutes: number;
}

export interface DailyActivityState {
    date: string;
    minutesUsed: number;
    lastGameId: string | null;
    todayGameIds: string[];
}

export interface PluginSettingsStore {
    autoAcceptQuests: boolean;
    maxDailyFetches: number;
    maxDailyQuests: number;
    enableWatchVideo: boolean;
    enablePlayOnDesktop: boolean;
    enableStreamOnDesktop: boolean;
    enablePlayActivity: boolean;
    showNotifications: boolean;
    logProgress: boolean;
    favoriteGames?: FavoriteGame[];
    activityConfig?: ActivitySpoofConfig;
    activityDaily?: DailyActivityState;
    fetchState?: DailyFetchState;
    questState?: DailyQuestState;
}

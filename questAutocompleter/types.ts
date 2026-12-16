/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const SUPPORTED_TASKS = ["WATCH_VIDEO", "PLAY_ON_DESKTOP", "STREAM_ON_DESKTOP", "PLAY_ACTIVITY"] as const;
export type SupportedTask = typeof SUPPORTED_TASKS[number];

export type HostOS = "win32" | "darwin" | "linux";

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
}

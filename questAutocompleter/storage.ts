/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { ActivitySpoofConfig, DailyActivityState, DailyFetchState, DailyQuestState, FavoriteGame } from "./types";
import { getOptionalSettingsStore } from "./utils";

const FETCH_STATE_KEY = "QuestAutocompleter_fetchState";
const QUEST_STATE_KEY = "QuestAutocompleter_questState";
const FAVORITE_GAMES_KEY = "QuestAutocompleter_favoriteGames";
const ACTIVITY_CONFIG_KEY = "QuestAutocompleter_activityConfig";
const ACTIVITY_DAILY_KEY = "QuestAutocompleter_activityDaily";

export const DEFAULT_ACTIVITY_CONFIG: ActivitySpoofConfig = {
    enabled: false,
    peakStartHour: 18,
    peakEndHour: 1,
    minSessionMinutes: 45,
    maxSessionMinutes: 240,
    dailyMaxMinutes: 300,
    streamChancePct: 20
};

export function getTodayKey(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function randomBetween(min: number, max: number): number {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function jitterMs(baseMs: number, varianceRatio = 0.2): number {
    const delta = baseMs * varianceRatio;
    return Math.max(1000, Math.round(baseMs + (Math.random() * 2 - 1) * delta));
}

export function loadFetchState(): DailyFetchState {
    const today = getTodayKey();
    try {
        const raw = localStorage.getItem(FETCH_STATE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as DailyFetchState;
            if (parsed.date === today && typeof parsed.count === "number") {
                return parsed;
            }
        }
    } catch { }
    return { date: today, count: 0, lastFetchAt: 0 };
}

export function saveFetchState(state: DailyFetchState) {
    try {
        localStorage.setItem(FETCH_STATE_KEY, JSON.stringify(state));
    } catch { }
}

export function getMaxDailyFetches(configured?: number): number {
    const val = Math.round(configured ?? 2);
    return Math.min(3, Math.max(1, val));
}

export function getNextFetchDelayMs(state: DailyFetchState, maxFetches: number): number | null {
    if (state.count >= maxFetches) return null;

    const minSpacingMs = 3 * 60 * 60_000;
    const sinceLast = state.lastFetchAt > 0 ? Date.now() - state.lastFetchAt : Infinity;

    let targetDelay: number;
    if (state.count === 0) {
        targetDelay = randomBetween(10 * 60_000, 25 * 60_000);
    } else if (state.count === 1) {
        targetDelay = randomBetween(240 * 60_000, 390 * 60_000);
    } else {
        targetDelay = randomBetween(300 * 60_000, 450 * 60_000);
    }

    if (sinceLast < minSpacingMs) {
        targetDelay = Math.max(targetDelay, minSpacingMs - sinceLast);
    }

    return targetDelay;
}

export function loadDailyQuestCount(): number {
    const today = getTodayKey();
    try {
        const raw = localStorage.getItem(QUEST_STATE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as DailyQuestState;
            if (parsed.date === today && typeof parsed.count === "number") {
                return parsed.count;
            }
        }
    } catch { }
    return 0;
}

export function incrementDailyQuestCount() {
    const count = loadDailyQuestCount() + 1;
    try {
        localStorage.setItem(QUEST_STATE_KEY, JSON.stringify({ date: getTodayKey(), count }));
    } catch { }
}

export function isDailyQuestCapReached(configuredCap?: number): boolean {
    const cap = Math.max(0, Math.round(configuredCap ?? 3));
    if (cap === 0) return false;
    return loadDailyQuestCount() >= cap;
}

export function loadFavoriteGames(): FavoriteGame[] {
    const store = getOptionalSettingsStore();
    if (store && Array.isArray(store.favoriteGames) && store.favoriteGames.length > 0) {
        return store.favoriteGames;
    }
    try {
        const raw = localStorage.getItem(FAVORITE_GAMES_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length > 0) {
                if (store) store.favoriteGames = parsed;
                return parsed;
            }
        }
    } catch { }
    return store && Array.isArray(store.favoriteGames) ? store.favoriteGames : [];
}

export function saveFavoriteGames(games: FavoriteGame[]) {
    const copy = games.map(g => ({ ...g }));
    const store = getOptionalSettingsStore();
    if (store) {
        store.favoriteGames = copy;
    }
    try {
        localStorage.setItem(FAVORITE_GAMES_KEY, JSON.stringify(copy));
    } catch { }
}

export function loadActivityConfig(): ActivitySpoofConfig {
    const store = getOptionalSettingsStore();
    if (store?.activityConfig) {
        return { ...DEFAULT_ACTIVITY_CONFIG, ...store.activityConfig };
    }
    try {
        const raw = localStorage.getItem(ACTIVITY_CONFIG_KEY);
        if (raw) {
            const merged = { ...DEFAULT_ACTIVITY_CONFIG, ...JSON.parse(raw) };
            if (store) store.activityConfig = merged;
            return merged;
        }
    } catch { }
    return { ...DEFAULT_ACTIVITY_CONFIG };
}

export function saveActivityConfig(config: ActivitySpoofConfig) {
    const copy = { ...config };
    const store = getOptionalSettingsStore();
    if (store) {
        store.activityConfig = copy;
    }
    try {
        localStorage.setItem(ACTIVITY_CONFIG_KEY, JSON.stringify(copy));
    } catch { }
}

export function loadDailyActivityState(): DailyActivityState {
    const today = getTodayKey();
    const store = getOptionalSettingsStore();
    if (store?.activityDaily?.date === today) {
        return {
            date: today,
            minutesUsed: typeof store.activityDaily.minutesUsed === "number" ? store.activityDaily.minutesUsed : 0,
            lastGameId: store.activityDaily.lastGameId ?? null,
            todayGameIds: Array.isArray(store.activityDaily.todayGameIds) ? [...store.activityDaily.todayGameIds] : []
        };
    }
    try {
        const raw = localStorage.getItem(ACTIVITY_DAILY_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as DailyActivityState;
            if (parsed.date === today) {
                const state: DailyActivityState = {
                    date: today,
                    minutesUsed: typeof parsed.minutesUsed === "number" ? parsed.minutesUsed : 0,
                    lastGameId: parsed.lastGameId ?? null,
                    todayGameIds: Array.isArray(parsed.todayGameIds) ? parsed.todayGameIds : []
                };
                if (store) store.activityDaily = state;
                return state;
            }
        }
    } catch { }
    return { date: today, minutesUsed: 0, lastGameId: null, todayGameIds: [] };
}

export function saveDailyActivityState(state: DailyActivityState) {
    const copy: DailyActivityState = {
        date: state.date,
        minutesUsed: state.minutesUsed,
        lastGameId: state.lastGameId,
        todayGameIds: [...state.todayGameIds]
    };
    const store = getOptionalSettingsStore();
    if (store) {
        store.activityDaily = copy;
    }
    try {
        localStorage.setItem(ACTIVITY_DAILY_KEY, JSON.stringify(copy));
    } catch { }
}

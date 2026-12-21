/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { ActivitySpoofConfig, ActivitySpoofMode, DailyActivityState, DailyFetchState, DailyQuestState, FavoriteGame } from "./types";
import { getOptionalSettingsStore } from "./utils";

const FETCH_STATE_KEY = "Idlecorder_fetchState";
const QUEST_STATE_KEY = "Idlecorder_questState";
const FAVORITE_GAMES_KEY = "Idlecorder_favoriteGames";
const ACTIVITY_CONFIG_KEY = "Idlecorder_activityConfig";
const ACTIVITY_DAILY_KEY = "Idlecorder_activityDaily";

const LEGACY_FAVORITE_GAMES_KEY = "QuestAutocompleter_favoriteGames";
const LEGACY_FETCH_STATE_KEY = "QuestAutocompleter_fetchState";
const LEGACY_QUEST_STATE_KEY = "QuestAutocompleter_questState";

export const DEFAULT_ACTIVITY_CONFIG: ActivitySpoofConfig = {
    mode: "off",
    enabled: false,
    peakStartHour: 18,
    peakEndHour: 1,
    minSessionMinutes: 45,
    maxSessionMinutes: 240,
    dailyMaxMinutes: 300,
    streamChancePct: 20,
    maxStartDelayMinutes: 3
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

function readStorageWithLegacy(key: string, legacyKey?: string): string | null {
    try {
        const val = localStorage.getItem(key);
        if (val != null) return val;
        if (legacyKey) return localStorage.getItem(legacyKey);
    } catch { }
    return null;
}

export function loadFetchState(): DailyFetchState {
    const today = getTodayKey();
    const store = getOptionalSettingsStore();
    if (store?.fetchState?.date === today && typeof store.fetchState.count === "number") {
        return { ...store.fetchState };
    }
    try {
        const raw = readStorageWithLegacy(FETCH_STATE_KEY, LEGACY_FETCH_STATE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as DailyFetchState;
            if (parsed.date === today && typeof parsed.count === "number") {
                const clean = { date: today, count: parsed.count, lastFetchAt: parsed.lastFetchAt ?? 0 };
                if (store) store.fetchState = clean;
                return clean;
            }
        }
    } catch { }
    return { date: today, count: 0, lastFetchAt: 0 };
}

export function saveFetchState(state: DailyFetchState) {
    const clean: DailyFetchState = {
        date: state.date,
        count: state.count,
        lastFetchAt: state.lastFetchAt
    };
    const store = getOptionalSettingsStore();
    if (store) {
        store.fetchState = clean;
    }
    try {
        localStorage.setItem(FETCH_STATE_KEY, JSON.stringify(clean));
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
    const store = getOptionalSettingsStore();
    if (store?.questState?.date === today && typeof store.questState.count === "number") {
        return store.questState.count;
    }
    try {
        const raw = readStorageWithLegacy(QUEST_STATE_KEY, LEGACY_QUEST_STATE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as DailyQuestState;
            if (parsed.date === today && typeof parsed.count === "number") {
                if (store) store.questState = { date: today, count: parsed.count };
                return parsed.count;
            }
        }
    } catch { }
    return 0;
}

export function incrementDailyQuestCount() {
    const count = loadDailyQuestCount() + 1;
    const clean: DailyQuestState = { date: getTodayKey(), count };
    const store = getOptionalSettingsStore();
    if (store) {
        store.questState = clean;
    }
    try {
        localStorage.setItem(QUEST_STATE_KEY, JSON.stringify(clean));
    } catch { }
}

export function resetDailyCounters() {
    const today = getTodayKey();
    saveFetchState({ date: today, count: 0, lastFetchAt: 0 });
    const questClean: DailyQuestState = { date: today, count: 0 };
    const store = getOptionalSettingsStore();
    if (store) store.questState = questClean;
    try {
        localStorage.setItem(QUEST_STATE_KEY, JSON.stringify(questClean));
    } catch { }
    saveDailyActivityState({ date: today, minutesUsed: 0, lastGameId: null, todayGameIds: [] });
}

export function isDailyQuestCapReached(configuredCap?: number): boolean {
    const cap = Math.max(0, Math.round(configuredCap ?? 3));
    if (cap === 0) return false;
    return loadDailyQuestCount() >= cap;
}

function sanitizeFavoriteGames(games: FavoriteGame[]): FavoriteGame[] {
    const seen = new Set<string>();
    const out: FavoriteGame[] = [];
    for (const g of games) {
        if (!g?.id || !g?.name) continue;
        const id = String(g.id);
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({
            id,
            name: String(g.name),
            executables: Array.isArray(g.executables)
                ? g.executables
                    .filter((e: any) => e?.os && e?.name)
                    .map((e: any) => ({ os: String(e.os), name: String(e.name) }))
                : undefined
        });
    }
    return out;
}

export function loadFavoriteGames(): FavoriteGame[] {
    const store = getOptionalSettingsStore();
    if (store && Array.isArray(store.favoriteGames)) {
        if (store.favoriteGames.length > 0) {
            return sanitizeFavoriteGames(store.favoriteGames);
        }
        try {
            const raw = readStorageWithLegacy(FAVORITE_GAMES_KEY, LEGACY_FAVORITE_GAMES_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    const clean = sanitizeFavoriteGames(parsed);
                    store.favoriteGames = clean;
                    return clean;
                }
            }
        } catch { }
        return [];
    }
    try {
        const raw = readStorageWithLegacy(FAVORITE_GAMES_KEY, LEGACY_FAVORITE_GAMES_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) return sanitizeFavoriteGames(parsed);
        }
    } catch { }
    return [];
}

export function saveFavoriteGames(games: FavoriteGame[]) {
    const copy = sanitizeFavoriteGames(games);
    const store = getOptionalSettingsStore();
    if (store) {
        // Assign a fresh plain array copy so Vencord's SettingsStore persists cleanly without nested Proxies
        store.favoriteGames = copy.map(g => ({
            ...g,
            executables: g.executables ? g.executables.map(e => ({ ...e })) : undefined
        }));
    }
    try {
        localStorage.setItem(FAVORITE_GAMES_KEY, JSON.stringify(copy));
    } catch { }
}

function normalizeActivityConfig(raw: Partial<ActivitySpoofConfig>): ActivitySpoofConfig {
    const mode: ActivitySpoofMode = raw.mode === "automated" || raw.mode === "custom" || raw.mode === "off"
        ? raw.mode
        : raw.enabled ? "automated" : "off";
    return {
        ...DEFAULT_ACTIVITY_CONFIG,
        ...raw,
        mode,
        enabled: mode === "automated"
    };
}

export function loadActivityConfig(): ActivitySpoofConfig {
    const store = getOptionalSettingsStore();
    if (store?.activityConfig) {
        return normalizeActivityConfig(store.activityConfig);
    }
    try {
        const raw = localStorage.getItem(ACTIVITY_CONFIG_KEY);
        if (raw) {
            const merged = normalizeActivityConfig(JSON.parse(raw));
            if (store) store.activityConfig = merged;
            return merged;
        }
    } catch { }
    return { ...DEFAULT_ACTIVITY_CONFIG };
}

export function saveActivityConfig(config: ActivitySpoofConfig) {
    const copy = normalizeActivityConfig(config);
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

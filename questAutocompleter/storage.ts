/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { DailyFetchState, DailyQuestState } from "./types";

const FETCH_STATE_KEY = "QuestAutocompleter_fetchState";
const QUEST_STATE_KEY = "QuestAutocompleter_questState";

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

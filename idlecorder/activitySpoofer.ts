/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { RestAPI, RunningGameStore, SelectedChannelStore } from "@webpack/common";

import {
    loadActivityConfig,
    loadDailyActivityState,
    loadFavoriteGames,
    randomBetween,
    saveActivityConfig,
    saveDailyActivityState,
    saveFavoriteGames
} from "./storage";
import type { ActivitySpoofConfig, ActivitySpoofMode, DailyActivityState, FavoriteGame } from "./types";
import { getActiveFakeGamePid, log, notify, nudgeActiveFakeGame, startFakeGameSession, startFakeStreamSession, stopActiveFakeGame } from "./utils";

export type ActivitySpoofStatus =
    | "disabled"
    | "idle_custom"
    | "no_favorites"
    | "waiting_peak"
    | "daily_cap"
    | "paused_quest"
    | "paused_real_game"
    | "idle_delay"
    | "cooldown"
    | "playing";

export function isInVoiceChannel(): boolean {
    return Boolean(SelectedChannelStore?.getVoiceChannelId?.());
}

export function setActivityMode(mode: ActivitySpoofMode) {
    const config = loadActivityConfig();
    saveActivityConfig({ ...config, mode, enabled: mode === "automated" });
    clearTimers();
    stopCurrentFakeSession();
    nextStartAt = null;

    if (mode === "off") {
        status = "disabled";
        log("Activity Spoof: mode set to Off.");
        return;
    }
    if (mode === "custom") {
        status = "idle_custom";
        log("Activity Spoof: mode set to Custom (automated scheduler disabled).");
        return;
    }
    log("Activity Spoof: mode set to Automated.");
    evaluateActivityScheduler();
}

const ALIAS_EXPANSIONS: Record<string, string> = {
    cs2: "counter strike 2",
    csgo: "counter strike global offensive",
    gta5: "grand theft auto v",
    gtav: "grand theft auto v",
    lol: "league of legends",
    ow2: "overwatch 2",
    r6: "rainbow six",
    rl: "rocket league"
};

interface CatalogEntry extends FavoriteGame {
    searchText: string;
}

let cachedCatalog: CatalogEntry[] | null = null;
let catalogPromise: Promise<CatalogEntry[]> | null = null;

function getFavorites(): FavoriteGame[] {
    return loadFavoriteGames();
}

export function getFavoriteGamesList(): FavoriteGame[] {
    return [...getFavorites()];
}

export function addFavoriteGame(game: FavoriteGame): FavoriteGame[] {
    const current = getFavorites();
    const id = String(game.id);
    if (!current.some(f => String(f.id) === id)) {
        const next = [...current, { ...game, id }];
        saveFavoriteGames(next);
        log(`Activity Spoof: added favorite "${game.name}" (total: ${next.length}).`);
        reloadActivitySpoof();
        return loadFavoriteGames();
    }
    return [...current];
}

export function removeFavoriteGame(id: string): FavoriteGame[] {
    const targetId = String(id);
    const next = getFavorites().filter(f => String(f.id) !== targetId);
    saveFavoriteGames(next);
    log(`Activity Spoof: removed favorite (total: ${next.length}).`);
    reloadActivitySpoof();
    return loadFavoriteGames();
}

function normalizeSearchText(text: string): string {
    return text
        .toLowerCase()
        .replace(/[-:.'’/]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

let isOnline = true;
let questBusy = false;
let currentFakePid: number | null = null;
let currentGame: FavoriteGame | null = null;
let stopFakeGame: (() => void) | null = null;
let stopFakeStream: (() => void) | null = null;

let status: ActivitySpoofStatus = "disabled";
let sessionStartedAt: number | null = null;
let sessionEndsAt: number | null = null;
let nextStartAt: number | null = null;

let schedulerTimer: ReturnType<typeof setTimeout> | null = null;
let sessionEndTimer: ReturnType<typeof setTimeout> | null = null;
let streamStartTimer: ReturnType<typeof setTimeout> | null = null;
let streamEndTimer: ReturnType<typeof setTimeout> | null = null;
let minuteTicker: ReturnType<typeof setInterval> | null = null;

function clearTimers() {
    if (schedulerTimer) { clearTimeout(schedulerTimer); schedulerTimer = null; }
    if (sessionEndTimer) { clearTimeout(sessionEndTimer); sessionEndTimer = null; }
    if (streamStartTimer) { clearTimeout(streamStartTimer); streamStartTimer = null; }
    if (streamEndTimer) { clearTimeout(streamEndTimer); streamEndTimer = null; }
    if (minuteTicker) { clearInterval(minuteTicker); minuteTicker = null; }
}

function stopStreamOnly() {
    if (streamStartTimer) { clearTimeout(streamStartTimer); streamStartTimer = null; }
    if (streamEndTimer) { clearTimeout(streamEndTimer); streamEndTimer = null; }
    if (stopFakeStream) {
        stopFakeStream();
        stopFakeStream = null;
        log("Activity Spoof: stopped stream.");
    }
}

let keepaliveTicks = 0;

function commitElapsedMinutes() {
    if (!sessionStartedAt || !isOnline || status !== "playing") return;
    const now = Date.now();
    const rawElapsedMin = Math.floor((now - sessionStartedAt) / 60_000);
    if (rawElapsedMin <= 0) return;

    // Prevent sleep/suspend clock jumps from inflating today's recorded minutes
    const elapsedMin = rawElapsedMin > 3 ? 1 : rawElapsedMin;
    sessionStartedAt = rawElapsedMin > 3 ? now : sessionStartedAt + rawElapsedMin * 60_000;

    const daily = loadDailyActivityState();
    daily.minutesUsed += elapsedMin;
    saveDailyActivityState(daily);

    // Periodically re-sync RunningGameStore & presence (preserving original start timestamp)
    // so Discord Desktop keeps recording the session after reconnects or throttles.
    keepaliveTicks++;
    if (keepaliveTicks % 5 === 0) {
        nudgeActiveFakeGame(true);
    }
}

function stopCurrentFakeSession() {
    commitElapsedMinutes();
    stopStreamOnly();
    if (sessionEndTimer) { clearTimeout(sessionEndTimer); sessionEndTimer = null; }
    if (minuteTicker) { clearInterval(minuteTicker); minuteTicker = null; }
    if (stopFakeGame) {
        stopFakeGame();
        stopFakeGame = null;
    }
    stopActiveFakeGame();
    currentFakePid = null;
    currentGame = null;
    sessionStartedAt = null;
    sessionEndsAt = null;
    keepaliveTicks = 0;
}

export function isWithinPeakHours(startHour: number, endHour: number, date = new Date()): boolean {
    const h = date.getHours();
    if (startHour === endHour) return true;
    if (startHour < endHour) return h >= startHour && h < endHour;
    return h >= startHour || h < endHour;
}

function hasRealRunningGame(): boolean {
    const games = RunningGameStore?.getRunningGames?.() ?? [];
    const fakePid = currentFakePid ?? getActiveFakeGamePid();
    if (fakePid == null) return games.length > 0;
    return games.some((g: any) => g.pid !== fakePid);
}

function pickNextGame(favorites: FavoriteGame[], daily: DailyActivityState): FavoriteGame {
    if (favorites.length === 1) return favorites[0];

    const last = daily.lastGameId ? favorites.find(f => f.id === daily.lastGameId) : null;
    if (last) {
        const stickyChance = daily.todayGameIds.length >= 2 ? 0.70 : 0.45;
        if (Math.random() < stickyChance) return last;
    }

    const pool = last ? favorites.filter(f => f.id !== last.id) : favorites;
    return pool[Math.floor(Math.random() * pool.length)];
}

function pickSessionDurationMs(config: ActivitySpoofConfig, remainingDailyMs: number): number {
    const minM = Math.max(15, Math.min(240, Math.round(config.minSessionMinutes)));
    const maxM = Math.max(minM, Math.min(240, Math.round(config.maxSessionMinutes)));

    const roll = Math.random();
    let chosenMin: number;
    if (roll < 0.45) {
        chosenMin = randomBetween(minM, Math.min(maxM, Math.max(minM, 90)));
    } else if (roll < 0.85) {
        const low = Math.min(maxM, Math.max(minM, 75));
        const high = Math.min(maxM, Math.max(low, 165));
        chosenMin = randomBetween(low, high);
    } else {
        const low = Math.min(maxM, Math.max(minM, 150));
        chosenMin = randomBetween(low, maxM);
    }

    return Math.min(chosenMin * 60_000, remainingDailyMs);
}

function pickBreakDurationMs(lastSessionMs: number): number {
    const ratio = randomBetween(85, 100) / 100;
    const raw = Math.round(lastSessionMs * ratio);
    return Math.min(240 * 60_000, Math.max(20 * 60_000, raw));
}

function scheduleEvaluation(delayMs: number, nextStatus: ActivitySpoofStatus) {
    if (schedulerTimer) { clearTimeout(schedulerTimer); schedulerTimer = null; }
    status = nextStatus;
    nextStartAt = Date.now() + delayMs;
    schedulerTimer = setTimeout(() => {
        schedulerTimer = null;
        nextStartAt = null;
        evaluateActivityScheduler();
    }, delayMs);
}

function startSession(forceImmediate = false, preferredGameId?: string) {
    const config = loadActivityConfig();
    const favorites = getFavorites();

    if (config.mode !== "automated" && !forceImmediate) {
        status = config.mode === "custom" ? "idle_custom" : "disabled";
        return;
    }
    if (favorites.length === 0) {
        status = "no_favorites";
        return;
    }
    if (!isOnline) {
        status = "disabled";
        return;
    }
    if (questBusy) {
        status = "paused_quest";
        return;
    }
    if (hasRealRunningGame()) {
        status = "paused_real_game";
        return;
    }

    const daily = loadDailyActivityState();
    const dailyMaxMs = Math.max(30, config.dailyMaxMinutes) * 60_000;
    const remainingDailyMs = dailyMaxMs - daily.minutesUsed * 60_000;
    if (remainingDailyMs < 15 * 60_000) {
        status = "daily_cap";
        return;
    }

    if (!forceImmediate && !isWithinPeakHours(config.peakStartHour, config.peakEndHour)) {
        scheduleEvaluation(10 * 60_000, "waiting_peak");
        return;
    }

    const game = (preferredGameId ? favorites.find(f => f.id === preferredGameId) : null) ?? pickNextGame(favorites, daily);
    const sessionMs = pickSessionDurationMs(config, remainingDailyMs);
    const pid = randomBetween(4000, 32000);

    // Set currentFakePid before dispatching RUNNING_GAMES_CHANGE synchronously
    currentFakePid = pid;
    currentGame = game;
    status = "playing";
    sessionStartedAt = Date.now();
    sessionEndsAt = sessionStartedAt + sessionMs;
    nextStartAt = null;

    const handle = startFakeGameSession(game, pid, true);
    stopFakeGame = handle.stop;

    daily.lastGameId = game.id;
    if (!daily.todayGameIds.includes(game.id)) {
        daily.todayGameIds.push(game.id);
    }
    saveDailyActivityState(daily);

    log(`Activity Spoof: playing "${game.name}" for ~${Math.round(sessionMs / 60_000)}m.`);

    minuteTicker = setInterval(() => commitElapsedMinutes(), 60_000);

    // Optional VC-only streaming for a subset of the session
    if (config.streamChancePct > 0 && Math.random() * 100 < config.streamChancePct) {
        const delayBeforeStream = sessionMs > 25 * 60_000
            ? randomBetween(10, 22) * 60_000
            : randomBetween(2, 5) * 60_000;

        if (delayBeforeStream < sessionMs - 5 * 60_000) {
            streamStartTimer = setTimeout(() => {
                streamStartTimer = null;
                if (status !== "playing" || !currentGame || currentFakePid == null) return;
                if (!SelectedChannelStore?.getVoiceChannelId?.()) return;

                const streamHandle = startFakeStreamSession(currentGame.id, currentFakePid);
                stopFakeStream = streamHandle.stop;
                const remaining = Math.max(60_000, (sessionEndsAt ?? Date.now()) - Date.now());
                const streamLen = Math.round(remaining * (randomBetween(35, 70) / 100));
                log(`Activity Spoof: streaming "${currentGame.name}" in VC for ~${Math.round(streamLen / 60_000)}m.`);

                streamEndTimer = setTimeout(() => {
                    streamEndTimer = null;
                    stopStreamOnly();
                }, streamLen);
            }, delayBeforeStream);
        }
    }

    sessionEndTimer = setTimeout(() => {
        const finishedMs = sessionMs;
        const finishedName = game.name;
        stopCurrentFakeSession();
        const latestConfig = loadActivityConfig();
        if (latestConfig.mode !== "automated") {
            status = latestConfig.mode === "custom" ? "idle_custom" : "disabled";
            log(`Activity Spoof: finished custom session "${finishedName}".`);
            return;
        }
        const breakMs = pickBreakDurationMs(finishedMs);
        log(`Activity Spoof: closed "${finishedName}". Taking ~${Math.round(breakMs / 60_000)}m break.`);
        scheduleEvaluation(breakMs, "cooldown");
    }, sessionMs);
}

export function evaluateActivityScheduler() {
    if (status === "playing") return;

    const config = loadActivityConfig();
    const favorites = getFavorites();

    if (config.mode !== "automated") {
        clearTimers();
        nextStartAt = null;
        status = config.mode === "custom" ? "idle_custom" : "disabled";
        return;
    }
    if (favorites.length === 0) {
        status = "no_favorites";
        return;
    }
    if (!isOnline) {
        status = "disabled";
        return;
    }
    if (questBusy) {
        status = "paused_quest";
        return;
    }
    if (hasRealRunningGame()) {
        status = "paused_real_game";
        return;
    }

    const daily = loadDailyActivityState();
    if (daily.minutesUsed >= config.dailyMaxMinutes) {
        status = "daily_cap";
        return;
    }

    if (!isWithinPeakHours(config.peakStartHour, config.peakEndHour)) {
        scheduleEvaluation(10 * 60_000, "waiting_peak");
        return;
    }

    if (!schedulerTimer) {
        const maxDelay = Math.max(0, Math.min(30, Math.round(config.maxStartDelayMinutes ?? 3)));
        if (maxDelay === 0) {
            log("Activity Spoof: starting session immediately.");
            startSession(false);
            return;
        }
        const graceMs = randomBetween(1, maxDelay) * 60_000;
        log(`Activity Spoof: next session scheduled in ~${Math.round(graceMs / 60_000)}m.`);
        scheduleEvaluation(graceMs, "idle_delay");
    }
}

export function startActivitySessionNow(preferredGameId?: string) {
    clearTimers();
    stopCurrentFakeSession();
    startSession(true, preferredGameId);
}

export function startActivityStreamNow(preferredGameId?: string): boolean {
    if (!SelectedChannelStore?.getVoiceChannelId?.()) {
        notify("Join a voice channel first to stream.", "critical", "activity:stream-vc");
        log("Activity Spoof: cannot stream – not in a voice channel.");
        return false;
    }

    if (status !== "playing" || !currentGame || currentFakePid == null || (preferredGameId && currentGame.id !== preferredGameId)) {
        startActivitySessionNow(preferredGameId);
    }

    if (status !== "playing" || !currentGame || currentFakePid == null) {
        return false;
    }

    stopStreamOnly();
    const streamHandle = startFakeStreamSession(currentGame.id, currentFakePid);
    stopFakeStream = streamHandle.stop;
    log(`Activity Spoof: streaming "${currentGame.name}" in VC.`);
    return true;
}

export function stopActivityStreamNow() {
    stopStreamOnly();
}

export function stopActivitySessionEarly() {
    const playedMs = sessionStartedAt ? Date.now() - sessionStartedAt : 30 * 60_000;
    stopCurrentFakeSession();
    clearTimers();
    const config = loadActivityConfig();
    if (config.mode !== "automated") {
        status = config.mode === "custom" ? "idle_custom" : "disabled";
        log("Activity Spoof: stopped session.");
        return;
    }
    const breakMs = pickBreakDurationMs(Math.max(15 * 60_000, playedMs));
    log(`Activity Spoof: stopped early. Next check in ~${Math.round(breakMs / 60_000)}m.`);
    scheduleEvaluation(breakMs, "cooldown");
}

export function reloadActivitySpoof() {
    const config = loadActivityConfig();
    if (config.mode !== "automated") {
        clearTimers();
        if (config.mode === "off") {
            stopCurrentFakeSession();
            status = "disabled";
        } else if (status !== "playing") {
            status = "idle_custom";
        }
        nextStartAt = null;
        return;
    }
    if (status !== "playing") {
        clearTimers();
        evaluateActivityScheduler();
    }
}

export function setActivityOnline(online: boolean) {
    isOnline = online;
    if (!online) {
        clearTimers();
        stopCurrentFakeSession();
        nextStartAt = null;
        status = "disabled";
    } else {
        evaluateActivityScheduler();
    }
}

export function pauseActivitySpoofForQuest() {
    questBusy = true;
    if (status === "playing") {
        stopCurrentFakeSession();
        log("Activity Spoof: yielded to active quest.");
    }
    clearTimers();
    nextStartAt = null;
    if (loadActivityConfig().mode !== "off") {
        status = "paused_quest";
    }
}

export function notifyQuestRunnerIdle() {
    questBusy = false;
    const config = loadActivityConfig();
    if (config.mode === "automated" && status === "paused_quest") {
        evaluateActivityScheduler();
    } else if (config.mode === "custom" && status === "paused_quest") {
        status = "idle_custom";
    }
}

export function onActivityRunningGamesChanged() {
    if (questBusy) return;

    const config = loadActivityConfig();
    if (hasRealRunningGame()) {
        if (status === "playing") {
            const name = currentGame?.name ?? "game";
            stopCurrentFakeSession();
            clearTimers();
            log(`Activity Spoof: paused "${name}" – real game detected.`);
            notify(`Paused "${name}" spoof because a real game is running.`, undefined, "activity:realgame");
            status = "paused_real_game";
        } else if (config.mode === "automated") {
            clearTimers();
            nextStartAt = null;
            status = "paused_real_game";
        }
        return;
    }

    if (status === "paused_real_game") {
        if (config.mode === "automated") {
            const cooldownMs = randomBetween(15, 30) * 60_000;
            log(`Activity Spoof: real game closed. Resuming schedule in ~${Math.round(cooldownMs / 60_000)}m.`);
            scheduleEvaluation(cooldownMs, "cooldown");
        } else if (config.mode === "custom") {
            status = "idle_custom";
        }
    }
}

export function onActivityVoiceStateUpdate() {
    if (stopFakeStream && !SelectedChannelStore?.getVoiceChannelId?.()) {
        stopStreamOnly();
    }
}

export function shutdownActivitySpoofer() {
    clearTimers();
    stopCurrentFakeSession();
    nextStartAt = null;
    status = "disabled";
}

export function getActivitySpoofState() {
    const config = loadActivityConfig();
    const daily = loadDailyActivityState();
    return {
        status,
        currentGame,
        isStreaming: stopFakeStream != null,
        sessionEndsAt,
        nextStartAt,
        dailyMinutesUsed: daily.minutesUsed,
        dailyMaxMinutes: config.dailyMaxMinutes
    };
}

export async function searchDetectableGames(query: string): Promise<FavoriteGame[]> {
    const q = query.trim();
    if (!q) return [];

    // Direct Application ID lookup
    if (/^\d{17,20}$/.test(q)) {
        try {
            const res = await RestAPI.get({ url: `/applications/public?application_ids=${q}` });
            const app = res.body?.[0];
            if (app?.id && app?.name) {
                return [{ id: app.id, name: app.name, executables: app.executables }];
            }
        } catch { }
    }

    if (!cachedCatalog) {
        catalogPromise ??= RestAPI.get({ url: "/applications/detectable" })
            .then((res: any) => {
                const list = Array.isArray(res.body) ? res.body : [];
                const mapped: CatalogEntry[] = list
                    .filter((a: any) => a?.id && a?.name)
                    .map((a: any) => {
                        const aliases = Array.isArray(a.aliases) ? a.aliases.join(" ") : "";
                        return {
                            id: String(a.id),
                            name: String(a.name),
                            executables: Array.isArray(a.executables) ? a.executables : undefined,
                            searchText: normalizeSearchText(`${a.name} ${aliases}`)
                        };
                    });
                cachedCatalog = mapped;
                return mapped;
            })
            .catch(() => {
                catalogPromise = null;
                return [];
            });
        await catalogPromise;
    }

    const normalized = normalizeSearchText(q);
    const expanded = ALIAS_EXPANSIONS[normalized] ?? normalized;
    const tokens = expanded.split(" ").filter(Boolean);

    const matches = (cachedCatalog ?? []).filter(g => tokens.every(tok => g.searchText.includes(tok)));
    matches.sort((a, b) => {
        const aExact = a.searchText.startsWith(expanded) ? 0 : 1;
        const bExact = b.searchText.startsWith(expanded) ? 0 : 1;
        return aExact - bExact || a.name.localeCompare(b.name);
    });
    return matches.slice(0, 25).map(({ id, name, executables }) => ({ id, name, executables }));
}

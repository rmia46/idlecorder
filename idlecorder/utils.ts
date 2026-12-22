/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { find } from "@webpack";
import { ApplicationStreamingStore, FluxDispatcher, RunningGameStore, showToast } from "@webpack/common";

import { HostOS, LogEntry, LogLevel, LogSource, PluginSettingsStore, SUPPORTED_TASKS, SupportedTask } from "./types";

const MAX_UI_LOGS = 60;
export const recentLogs: LogEntry[] = [];
const warnedOnce = new Set<string>();

let settingsRef: PluginSettingsStore | null = null;
let questsStore: any = null;

export function bindSettingsStore(store: PluginSettingsStore) {
    settingsRef = store;
}

export function getSettingsStore(): PluginSettingsStore {
    if (!settingsRef) {
        throw new Error("Idlecorder settings store not initialized");
    }
    return settingsRef;
}

export function getOptionalSettingsStore(): PluginSettingsStore | null {
    return settingsRef;
}

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export function getQuestsStore() {
    questsStore ??= find((m: any) => m?.quests instanceof Map && typeof m.getQuest === "function", { isIndirect: true });
    return questsStore;
}

function classifyLog(msg: string): { source: LogSource; level: LogLevel; } {
    const lower = msg.toLowerCase();
    let source: LogSource = "System";
    if (lower.startsWith("activity spoof")) {
        source = "Spoof";
    } else if (
        lower.includes("quest") ||
        lower.includes("enrolled") ||
        lower.includes("queued") ||
        lower.includes("scan") ||
        lower.includes("video") ||
        lower.includes("spoofed game") ||
        lower.includes("spoofed stream") ||
        lower.includes("progress:") ||
        lower.includes("completed:") ||
        lower.includes("deferred") ||
        lower.includes("auto-accept")
    ) {
        source = "Quest";
    }

    let level: LogLevel = "info";
    if (lower.includes("error") || lower.includes("failed") || lower.includes("gave up")) {
        level = "err";
    } else if (lower.includes("paused") || lower.includes("deferred") || lower.includes("rate limited") || lower.includes("cannot ") || lower.includes("offline") || lower.includes("warning") || lower.includes("lost")) {
        level = "warn";
    } else if (lower.includes("completed:") || lower.includes("enrolled:") || lower.includes("added favorite")) {
        level = "ok";
    }

    return { source, level };
}

export function log(...args: any[]) {
    const msg = args.map(a => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const { source, level } = classifyLog(msg);
    recentLogs.unshift({ time, level, source, message: msg });
    if (recentLogs.length > MAX_UI_LOGS) recentLogs.pop();

    if (settingsRef?.logProgress ?? true) {
        console.log("[Idlecorder]", ...args);
    }
}

export function clearLogs() {
    recentLogs.length = 0;
}

export function formatLogsText(entries: LogEntry[] = recentLogs): string {
    if (entries.length === 0) return "No activity logged yet.";
    return entries.map(e => `[${e.time}] [${e.source}/${e.level.toUpperCase()}] ${e.message}`).join("\n");
}

export function clearWarnedOnce() {
    warnedOnce.clear();
}

export function notify(text: string, variant?: "success" | "critical", onceKey?: string) {
    if (onceKey) {
        if (warnedOnce.has(onceKey)) return;
        warnedOnce.add(onceKey);
    }
    if (!(settingsRef?.showNotifications ?? true)) return;
    try {
        showToast({ text: `Idlecorder: ${text}`, variant });
    } catch { }
}

export function detectHostOS(): HostOS {
    const platform = (navigator.platform || navigator.userAgent || "").toLowerCase();
    if (platform.includes("win")) return "win32";
    if (platform.includes("mac") || platform.includes("darwin")) return "darwin";
    return "linux";
}

export function buildFakeGameLaunch(appData: any) {
    const os = detectHostOS();
    const osExe = appData.executables?.find((x: any) => x.os === os);
    const fallbackExe = appData.executables?.[0];
    const rawName = (osExe ?? fallbackExe)?.name?.replace(/^>/, "") ?? "";
    const safeAppName = String(appData.name || "Game").replace(/[\\/:*?"<>|]/g, "");

    if (os === "win32") {
        const exeName = rawName || `${safeAppName}.exe`;
        return {
            cmdLine: `C:\\Program Files\\${safeAppName}\\${exeName}`,
            exeName,
            exePath: `c:/program files/${safeAppName.toLowerCase()}/${exeName}`,
        };
    }

    if (os === "darwin") {
        const exeName = rawName || safeAppName;
        const path = `/Applications/${safeAppName}.app/Contents/MacOS/${exeName}`;
        return { cmdLine: path, exeName, exePath: path };
    }

    const exeName = rawName || safeAppName.toLowerCase().replace(/\s+/g, "-");
    const path = `/usr/bin/${exeName}`;
    return { cmdLine: path, exeName, exePath: path };
}

export function getTaskConfig(quest: any) {
    return quest.config.taskConfig ?? quest.config.taskConfigV2;
}

export function isTaskEnabled(task: SupportedTask): boolean {
    const s = settingsRef;
    if (!s) return true;
    switch (task) {
        case "WATCH_VIDEO": return s.enableWatchVideo;
        case "PLAY_ON_DESKTOP": return s.enablePlayOnDesktop;
        case "STREAM_ON_DESKTOP": return s.enableStreamOnDesktop;
        case "PLAY_ACTIVITY": return s.enablePlayActivity;
    }
}

export function getSupportedTask(quest: any): SupportedTask | undefined {
    const tasks = getTaskConfig(quest)?.tasks;
    if (!tasks) return undefined;
    return SUPPORTED_TASKS.find(t => tasks[t] != null && isTaskEnabled(t));
}

export function getAnyTaskName(quest: any): string {
    const tasks = getTaskConfig(quest)?.tasks;
    if (!tasks) return "UNKNOWN";
    return Object.keys(tasks)[0] ?? "UNKNOWN";
}

export function isCompletable(quest: any): boolean {
    if (new Date(quest.config.expiresAt).getTime() <= Date.now()) return false;
    return getSupportedTask(quest) != null;
}

export function isEnrolled(quest: any): boolean {
    return !!quest.userStatus?.enrolledAt;
}

export function isCompleted(quest: any): boolean {
    return !!quest.userStatus?.completedAt;
}

export function refreshQuest(quest: any) {
    return getQuestsStore()?.quests?.get(quest.id) ?? quest;
}

let originalGetRunningGames: (() => any[]) | null = null;
let originalGetGameForPID: ((pid: number) => any) | null = null;
let activeFakeGame: any = null;
let activeFakeBroadcast = false;
let activeFakePid: number | null = null;

export function getActiveFakeGamePid(): number | null {
    return activeFakePid;
}

export function nudgeActiveFakeGame(refreshPresence = false) {
    if (!activeFakeGame || !originalGetRunningGames || !RunningGameStore) return;
    const realGames = originalGetRunningGames.call(RunningGameStore);
    FluxDispatcher.dispatch({
        type: "RUNNING_GAMES_CHANGE",
        removed: [],
        added: [activeFakeGame],
        games: [...realGames, activeFakeGame]
    });
    if (refreshPresence && activeFakeBroadcast) {
        FluxDispatcher.dispatch({
            type: "LOCAL_ACTIVITY_UPDATE",
            activity: {
                application_id: activeFakeGame.id,
                name: activeFakeGame.name,
                type: 0,
                timestamps: { start: activeFakeGame.start }
            },
            pid: activeFakeGame.pid
        });
    }
}

export function stopActiveFakeGame() {
    if (!activeFakeGame && !originalGetRunningGames) return;

    const removed = activeFakeGame;
    const pid = activeFakePid;
    const hadBroadcast = activeFakeBroadcast;

    if (originalGetRunningGames && RunningGameStore) {
        RunningGameStore.getRunningGames = originalGetRunningGames;
    }
    if (originalGetGameForPID && RunningGameStore) {
        RunningGameStore.getGameForPID = originalGetGameForPID;
    }

    const currentReal = originalGetRunningGames && RunningGameStore
        ? originalGetRunningGames.call(RunningGameStore)
        : [];

    originalGetRunningGames = null;
    originalGetGameForPID = null;
    activeFakeGame = null;
    activeFakePid = null;
    activeFakeBroadcast = false;

    if (removed) {
        FluxDispatcher.dispatch({
            type: "RUNNING_GAMES_CHANGE",
            removed: [removed],
            added: [],
            games: currentReal
        });
    }
    if (hadBroadcast) {
        FluxDispatcher.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", activity: null, pid });
        FluxDispatcher.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", activity: null });
    }
}

export function startFakeGameSession(
    appData: { id: string; name: string; executables?: { os: string; name: string; }[]; },
    pid: number,
    broadcastPresence = false
) {
    // Strictly enforce one fake game at a time by stopping any prior session first
    stopActiveFakeGame();

    const launchInfo = buildFakeGameLaunch(appData);
    const start = Date.now();
    const fakeGame: any = {
        cmdLine: launchInfo.cmdLine,
        exeName: launchInfo.exeName,
        exePath: launchInfo.exePath,
        hidden: false,
        isLauncher: false,
        id: appData.id,
        name: appData.name,
        pid,
        pidPath: [pid],
        processName: appData.name,
        start,
    };

    originalGetRunningGames = RunningGameStore.getRunningGames;
    originalGetGameForPID = RunningGameStore.getGameForPID;
    activeFakeGame = fakeGame;
    activeFakePid = pid;
    activeFakeBroadcast = broadcastPresence;

    const priorGames = originalGetRunningGames.call(RunningGameStore);

    RunningGameStore.getRunningGames = () => [...originalGetRunningGames!.call(RunningGameStore), fakeGame];
    RunningGameStore.getGameForPID = (p: number) => (p === fakeGame.pid ? fakeGame : originalGetGameForPID!.call(RunningGameStore, p));
    FluxDispatcher.dispatch({
        type: "RUNNING_GAMES_CHANGE",
        removed: [],
        added: [fakeGame],
        games: [...priorGames, fakeGame]
    });

    if (broadcastPresence) {
        FluxDispatcher.dispatch({
            type: "LOCAL_ACTIVITY_UPDATE",
            activity: {
                application_id: appData.id,
                name: appData.name,
                type: 0,
                timestamps: { start }
            },
            pid
        });
    }

    let stopped = false;
    const stop = () => {
        if (stopped) return;
        stopped = true;
        if (activeFakeGame === fakeGame) {
            stopActiveFakeGame();
        }
    };

    return { fakeGame, stop };
}

export function startFakeStreamSession(applicationId: string, pid: number) {
    const realFunc = ApplicationStreamingStore.getStreamerActiveStreamMetadata;
    ApplicationStreamingStore.getStreamerActiveStreamMetadata = () => ({
        id: applicationId,
        pid,
        sourceName: null
    });

    let stopped = false;
    const stop = () => {
        if (stopped) return;
        stopped = true;
        ApplicationStreamingStore.getStreamerActiveStreamMetadata = realFunc;
    };

    return { stop };
}

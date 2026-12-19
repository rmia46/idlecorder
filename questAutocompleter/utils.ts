/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { find } from "@webpack";
import { ApplicationStreamingStore, FluxDispatcher, RunningGameStore, showToast } from "@webpack/common";

import { HostOS, PluginSettingsStore, SUPPORTED_TASKS, SupportedTask } from "./types";

const MAX_UI_LOGS = 30;
export const recentLogs: string[] = [];
const warnedOnce = new Set<string>();

let settingsRef: PluginSettingsStore | null = null;
let questsStore: any = null;

export function bindSettingsStore(store: PluginSettingsStore) {
    settingsRef = store;
}

export function getSettingsStore(): PluginSettingsStore {
    if (!settingsRef) {
        throw new Error("QuestAutocompleter settings store not initialized");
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

export function log(...args: any[]) {
    const msg = args.map(a => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    recentLogs.unshift(`[${time}] ${msg}`);
    if (recentLogs.length > MAX_UI_LOGS) recentLogs.pop();

    if (settingsRef?.logProgress ?? true) {
        console.log("[QuestAutocompleter]", ...args);
    }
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
        showToast({ text: `QuestAutocompleter: ${text}`, variant });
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

export function startFakeGameSession(
    appData: { id: string; name: string; executables?: { os: string; name: string; }[]; },
    pid: number,
    broadcastPresence = false
) {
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

    const realGetRunningGames = RunningGameStore.getRunningGames;
    const realGetGameForPID = RunningGameStore.getGameForPID;
    const priorGames = realGetRunningGames.call(RunningGameStore);

    RunningGameStore.getRunningGames = () => [...realGetRunningGames.call(RunningGameStore), fakeGame];
    RunningGameStore.getGameForPID = (p: number) => (p === fakeGame.pid ? fakeGame : realGetGameForPID.call(RunningGameStore, p));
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
        RunningGameStore.getRunningGames = realGetRunningGames;
        RunningGameStore.getGameForPID = realGetGameForPID;
        const currentReal = realGetRunningGames.call(RunningGameStore);
        FluxDispatcher.dispatch({ type: "RUNNING_GAMES_CHANGE", removed: [fakeGame], added: [], games: currentReal });
        if (broadcastPresence) {
            FluxDispatcher.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", activity: null, pid });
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

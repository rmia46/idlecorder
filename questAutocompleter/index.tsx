/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import { find, findByCodeLazy } from "@webpack";
import { ApplicationStreamingStore, FluxDispatcher, RestAPI, RunningGameStore, SelectedChannelStore, showToast } from "@webpack/common";

const settings = definePluginSettings({
    autoAcceptQuests: {
        type: OptionType.BOOLEAN,
        description: "Automatically accept all available quests",
        default: false,
        restartNeeded: false
    },
    maxDailyFetches: {
        type: OptionType.NUMBER,
        description: "Maximum quest list fetches per day over an online session (1 to 3)",
        default: 2,
        restartNeeded: false
    },
    maxDailyQuests: {
        type: OptionType.NUMBER,
        description: "Maximum quests to complete per day (0 = unlimited)",
        default: 3,
        restartNeeded: false
    },
    enableWatchVideo: {
        type: OptionType.BOOLEAN,
        description: "Allow WATCH_VIDEO quests (1x silent background playback)",
        default: true,
        restartNeeded: false
    },
    enablePlayOnDesktop: {
        type: OptionType.BOOLEAN,
        description: "Allow PLAY_ON_DESKTOP quests (paused if a real game is running)",
        default: true,
        restartNeeded: false
    },
    enableStreamOnDesktop: {
        type: OptionType.BOOLEAN,
        description: "Allow STREAM_ON_DESKTOP quests (requires active voice channel)",
        default: true,
        restartNeeded: false
    },
    enablePlayActivity: {
        type: OptionType.BOOLEAN,
        description: "Allow PLAY_ACTIVITY quests (requires active voice channel)",
        default: true,
        restartNeeded: false
    },
    showNotifications: {
        type: OptionType.BOOLEAN,
        description: "Show toast notifications for completed quests and safety warnings",
        default: true,
        restartNeeded: false
    },
    logProgress: {
        type: OptionType.BOOLEAN,
        description: "Log quest completion progress to console",
        default: true,
        restartNeeded: false
    }
});

const SUPPORTED_TASKS = ["WATCH_VIDEO", "PLAY_ON_DESKTOP", "STREAM_ON_DESKTOP", "PLAY_ACTIVITY"] as const;
type SupportedTask = typeof SUPPORTED_TASKS[number];

const BASE_SCAN_INTERVAL_MS = 90_000;
const FETCH_STATE_KEY = "QuestAutocompleter_fetchState";
const QUEST_STATE_KEY = "QuestAutocompleter_questState";

const fetchQuests = findByCodeLazy("QUESTS_FETCH_CURRENT_QUESTS_BEGIN") as () => Promise<unknown>;

// displayName doesn't survive minification, so match on shape instead
let questsStore: any = null;
function getQuestsStore() {
    questsStore ??= find((m: any) => m?.quests instanceof Map && typeof m.getQuest === "function", { isIndirect: true });
    return questsStore;
}

let isApp: boolean;
let isConnected = true;
let isNetworkOnline = typeof navigator !== "undefined" ? navigator.onLine : true;

let processingQuests = false;
let questQueue: any[] = [];
let activeQuestId: string | null = null;
let activeCleanup: (() => void) | null = null;
let scanTimer: ReturnType<typeof setTimeout> | null = null;
let fetchTimer: ReturnType<typeof setTimeout> | null = null;
let fluxUnsubs: (() => void)[] = [];
let windowUnsubs: (() => void)[] = [];
const warnedOnce = new Set<string>();

// async loops capture this and bail once it moves, otherwise they keep hitting the API after stop()
let generation = 0;

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const randomBetween = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;
const jitterMs = (baseMs: number, varianceRatio = 0.2) => {
    const delta = baseMs * varianceRatio;
    return Math.max(1000, Math.round(baseMs + (Math.random() * 2 - 1) * delta));
};

function isOnline(): boolean {
    return isConnected && isNetworkOnline;
}

function log(...args: any[]) {
    if (settings.store.logProgress) {
        console.log("[QuestAutocompleter]", ...args);
    }
}

function notify(text: string, variant?: "success" | "critical", onceKey?: string) {
    if (onceKey) {
        if (warnedOnce.has(onceKey)) return;
        warnedOnce.add(onceKey);
    }
    if (!settings.store.showNotifications) return;
    try {
        showToast({ text: `QuestAutocompleter: ${text}`, variant });
    } catch { }
}

interface DailyFetchState {
    date: string;
    count: number;
    lastFetchAt: number;
}

interface DailyQuestState {
    date: string;
    count: number;
}

function getTodayKey(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function loadFetchState(): DailyFetchState {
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

function saveFetchState(state: DailyFetchState) {
    try {
        localStorage.setItem(FETCH_STATE_KEY, JSON.stringify(state));
    } catch { }
}

function loadDailyQuestCount(): number {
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

function incrementDailyQuestCount() {
    const count = loadDailyQuestCount() + 1;
    try {
        localStorage.setItem(QUEST_STATE_KEY, JSON.stringify({ date: getTodayKey(), count }));
    } catch { }
}

function isDailyQuestCapReached(): boolean {
    const cap = Math.max(0, Math.round(settings.store.maxDailyQuests ?? 3));
    if (cap === 0) return false;
    return loadDailyQuestCount() >= cap;
}

function getMaxDailyFetches(): number {
    const val = Math.round(settings.store.maxDailyFetches ?? 2);
    return Math.min(3, Math.max(1, val));
}

/**
 * Computes a dynamic delay for the next quest fetch based on how many
 * fetches have already happened today, spacing 1-3 fetches naturally
 * across a long online session.
 */
function getNextFetchDelayMs(state: DailyFetchState): number | null {
    const maxFetches = getMaxDailyFetches();
    if (state.count >= maxFetches) return null;

    const minSpacingMs = 3 * 60 * 60_000; // never fetch more often than every 3h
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

type HostOS = "win32" | "darwin" | "linux";

function detectHostOS(): HostOS {
    const platform = (navigator.platform || navigator.userAgent || "").toLowerCase();
    if (platform.includes("win")) return "win32";
    if (platform.includes("mac") || platform.includes("darwin")) return "darwin";
    return "linux";
}

function buildFakeGameLaunch(appData: any) {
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
        return {
            cmdLine: path,
            exeName,
            exePath: path,
        };
    }

    const exeName = rawName || safeAppName.toLowerCase().replace(/\s+/g, "-");
    const path = `/usr/bin/${exeName}`;
    return {
        cmdLine: path,
        exeName,
        exePath: path,
    };
}

function getTaskConfig(quest: any) {
    return quest.config.taskConfig ?? quest.config.taskConfigV2;
}

function isTaskEnabled(task: SupportedTask): boolean {
    switch (task) {
        case "WATCH_VIDEO": return settings.store.enableWatchVideo;
        case "PLAY_ON_DESKTOP": return settings.store.enablePlayOnDesktop;
        case "STREAM_ON_DESKTOP": return settings.store.enableStreamOnDesktop;
        case "PLAY_ACTIVITY": return settings.store.enablePlayActivity;
    }
}

function getSupportedTask(quest: any): SupportedTask | undefined {
    const tasks = getTaskConfig(quest)?.tasks;
    if (!tasks) return undefined;
    return SUPPORTED_TASKS.find(t => tasks[t] != null && isTaskEnabled(t));
}

function isCompletable(quest: any): boolean {
    if (new Date(quest.config.expiresAt).getTime() <= Date.now()) return false;
    return getSupportedTask(quest) != null;
}

function isEnrolled(quest: any): boolean {
    return !!quest.userStatus?.enrolledAt;
}

function isCompleted(quest: any): boolean {
    return !!quest.userStatus?.completedAt;
}

// queued entries go stale while a long quest runs, so re-read before use
function refreshQuest(quest: any) {
    return getQuestsStore()?.quests?.get(quest.id) ?? quest;
}

async function enrollQuest(quest: any): Promise<boolean> {
    if (!isOnline()) return false;
    const name = quest.config.messages.questName;
    const MAX_RETRIES = 3;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        if (!isOnline()) return false;
        try {
            const res = await RestAPI.post({
                url: `/quests/${quest.id}/enroll`,
                body: {
                    location: 11,
                    is_targeted: false,
                    metadata_raw: null,
                    metadata_sealed: null,
                    traffic_metadata_raw: null
                }
            });

            if (res?.status === 429) {
                const waitMs = ((res.body?.retry_after ?? 5) + 1) * 1000;
                log(`Rate limited on "${name}" (attempt ${attempt}/${MAX_RETRIES}) – waiting ${Math.ceil(waitMs / 1000)}s...`);
                if (attempt < MAX_RETRIES) await sleep(waitMs);
                continue;
            }

            log(`Auto-accepted: ${name}`);
            return true;
        } catch (e: any) {
            const status: number = e?.status ?? e?.res?.status ?? 0;
            const body: any = e?.body ?? e?.res?.body ?? {};

            if (status === 429) {
                const waitMs = ((body?.retry_after ?? 5) + 1) * 1000;
                log(`Rate limited on "${name}" (attempt ${attempt}/${MAX_RETRIES}) – waiting ${Math.ceil(waitMs / 1000)}s...`);
                if (attempt < MAX_RETRIES) await sleep(waitMs);
                continue;
            }

            log(`Failed to accept "${name}" (status ${status}):`, body?.message ?? e);
            return false;
        }
    }

    log(`Gave up enrolling "${name}" after ${MAX_RETRIES} rate-limited attempts`);
    return false;
}

async function autoAcceptAvailableQuests(): Promise<boolean> {
    if (!settings.store.autoAcceptQuests || !isOnline()) return false;
    if (isDailyQuestCapReached()) return false;
    const store = getQuestsStore();
    if (!store?.quests) return false;

    const unaccepted = [...store.quests.values()].filter((q: any) =>
        !isEnrolled(q) && !isCompleted(q) && isCompletable(q)
    );

    if (unaccepted.length === 0) return false;

    log(`Auto-accepting ${unaccepted.length} quest(s)...`);
    let enrolledAny = false;

    for (const q of unaccepted) {
        if (!isOnline()) break;
        const ok = await enrollQuest(q);
        if (ok) enrolledAny = true;
        await sleep(randomBetween(3000, 6500));
    }

    return enrolledAny;
}

function syncQueueFromStore() {
    if (!isOnline()) return;
    if (isDailyQuestCapReached()) {
        const cap = Math.round(settings.store.maxDailyQuests ?? 3);
        notify(`Daily quest cap (${cap}) reached for today.`, undefined, `cap:${getTodayKey()}`);
        return;
    }

    const store = getQuestsStore();
    if (!store?.quests) return;

    const enrolled = [...store.quests.values()].filter((q: any) =>
        isEnrolled(q) && !isCompleted(q) && isCompletable(q)
    );

    let added = 0;
    for (const quest of enrolled) {
        if (quest.id === activeQuestId) continue;
        if (!questQueue.find(q => q.id === quest.id)) {
            questQueue.push(quest);
            added++;
            log(`Queued: ${quest.config.messages.questName}`);
        }
    }

    if (added > 0) log(`${added} quest(s) added to queue (total: ${questQueue.length})`);

    if (!processingQuests && questQueue.length > 0) {
        log("Starting processing loop...");
        doJob();
    }
}

async function scan() {
    if (!isOnline()) return;
    const newlyEnrolled = await autoAcceptAvailableQuests();
    if (newlyEnrolled) await sleep(randomBetween(1200, 2500));
    syncQueueFromStore();
}

async function fetchNewQuests() {
    if (!isOnline()) return;

    const state = loadFetchState();
    const maxFetches = getMaxDailyFetches();
    if (state.count >= maxFetches) return;

    try {
        log(`Checking for new quests (${state.count + 1}/${maxFetches} today)...`);
        await fetchQuests();
        saveFetchState({
            date: getTodayKey(),
            count: state.count + 1,
            lastFetchAt: Date.now()
        });
        await sleep(randomBetween(1000, 2000));
    } catch (e) {
        log("Quest fetch failed (will retry next cycle):", e);
        return;
    }
    await scan();
}

function scheduleNextScan(myGen: number) {
    if (myGen !== generation) return;
    if (scanTimer !== null) clearTimeout(scanTimer);

    scanTimer = setTimeout(async () => {
        if (myGen !== generation) return;
        if (isOnline()) await scan();
        scheduleNextScan(myGen);
    }, jitterMs(BASE_SCAN_INTERVAL_MS, 0.25));
}

function scheduleNextFetch(myGen: number) {
    if (myGen !== generation) return;
    if (fetchTimer !== null) {
        clearTimeout(fetchTimer);
        fetchTimer = null;
    }

    const state = loadFetchState();
    const delayMs = getNextFetchDelayMs(state);
    if (delayMs === null) {
        log(`Daily fetch budget reached (${state.count}/${getMaxDailyFetches()}); staying silent until tomorrow.`);
        return;
    }

    log(`Next quest fetch scheduled in ~${Math.round(delayMs / 60_000)} min.`);
    fetchTimer = setTimeout(async () => {
        if (myGen !== generation) return;
        if (isOnline()) {
            await fetchNewQuests();
        }
        scheduleNextFetch(myGen);
    }, delayMs);
}

function shutdown() {
    generation++;

    activeCleanup?.();
    activeCleanup = null;
    activeQuestId = null;
    processingQuests = false;
    questQueue = [];

    if (scanTimer !== null) {
        clearTimeout(scanTimer);
        scanTimer = null;
    }
    if (fetchTimer !== null) {
        clearTimeout(fetchTimer);
        fetchTimer = null;
    }
}

function startSession() {
    shutdown();
    warnedOnce.clear();

    const myGen = generation;
    isApp = typeof (window as any).DiscordNative !== "undefined";

    log(`Session started (isApp = ${isApp}, online = ${isOnline()})`);

    if (isOnline()) {
        syncQueueFromStore();
    }
    scheduleNextScan(myGen);
    scheduleNextFetch(myGen);
}

function scheduleNextJob(myGen: number, withCooldown = false) {
    if (myGen !== generation) return;
    if (!withCooldown || questQueue.length === 0) {
        doJob();
        return;
    }

    const cooldown = randomBetween(15_000, 45_000);
    setTimeout(() => {
        if (myGen === generation) doJob();
    }, cooldown);
}

function markQuestCompleted(questName: string) {
    incrementDailyQuestCount();
    log(`Completed: ${questName}`);
    notify(`Completed "${questName}" — ready to claim!`, "success");
}

function doJob() {
    activeCleanup?.();
    activeCleanup = null;
    activeQuestId = null;

    if (!isOnline() || isDailyQuestCapReached()) {
        processingQuests = false;
        return;
    }

    const queued = questQueue.shift();
    if (!queued) {
        processingQuests = false;
        log("All queued quests done.");
        return;
    }

    const quest = refreshQuest(queued);
    if (isCompleted(quest) || !isCompletable(quest)) {
        doJob();
        return;
    }

    processingQuests = true;
    activeQuestId = quest.id;

    try {
        startQuest(quest);
    } catch (e) {
        log(`Failed to start "${quest.config.messages?.questName}":`, e);
        doJob();
    }
}

function startQuest(quest: any) {
    const myGen = generation;
    const pid = randomBetween(2000, 32000);
    const questName = quest.config.messages.questName;
    const taskConfig = getTaskConfig(quest);
    const taskName = getSupportedTask(quest);

    if (!taskName) {
        doJob();
        return;
    }

    const taskData = taskConfig.tasks[taskName];
    const applicationId = quest.config.application?.id ?? taskData.applications?.[0]?.id;
    const applicationName = quest.config.application?.name ?? taskData.applications?.[0]?.name ?? questName;
    const secondsNeeded = taskData.target;
    let secondsDone = quest.userStatus?.progress?.[taskName]?.value ?? 0;

    if (taskName === "WATCH_VIDEO") {
        // Play silently in the background at 1x real-time speed; cap elapsed per tick so sleep never causes jumps
        let lastTick = Date.now();
        let completed = false;

        (async () => {
            try {
                log(`Playing video silently in background: ${questName} (~${Math.ceil((secondsNeeded - secondsDone) / 60)} min left)`);
                while (myGen === generation && secondsDone < secondsNeeded) {
                    const waitMs = randomBetween(10_000, 15_000);
                    await sleep(waitMs);
                    if (myGen !== generation) return;

                    const now = Date.now();
                    if (!isOnline()) {
                        lastTick = now;
                        continue;
                    }

                    const rawElapsed = (now - lastTick) / 1000;
                    const cappedElapsed = Math.min(rawElapsed, (waitMs / 1000) + 2);
                    lastTick = now;

                    secondsDone = Math.min(secondsNeeded, secondsDone + cappedElapsed);
                    const payloadTimestamp = secondsDone >= secondsNeeded
                        ? secondsNeeded
                        : Math.min(secondsNeeded, Math.floor(secondsDone) + Math.random() * 0.5);

                    const res = await RestAPI.post({
                        url: `/quests/${quest.id}/video-progress`,
                        body: { timestamp: payloadTimestamp }
                    });
                    completed = res.body?.completed_at != null;
                    log(`[${questName}] Video progress: ${Math.floor(secondsDone)}/${secondsNeeded}s`);

                    if (completed) break;
                }

                if (myGen !== generation) return;

                if (!completed && isOnline()) {
                    await RestAPI.post({
                        url: `/quests/${quest.id}/video-progress`,
                        body: { timestamp: secondsNeeded }
                    });
                }

                markQuestCompleted(questName);
            } catch (e) {
                log(`Error completing "${questName}":`, e);
            }
            scheduleNextJob(myGen, true);
        })();

    } else if (taskName === "PLAY_ON_DESKTOP") {
        if (!isApp) {
            log(`${questName} requires the desktop app – skipping`);
            doJob();
            return;
        }

        const realGamesNow = RunningGameStore.getRunningGames();
        if (realGamesNow.length > 0) {
            log(`Paused "${questName}" – real game already running (${realGamesNow[0]?.name ?? "unknown"}). Will retry later.`);
            notify(`Paused "${questName}" — real game already running.`, "critical", `realgame:${quest.id}`);
            doJob();
            return;
        }

        RestAPI.get({ url: `/applications/public?application_ids=${applicationId}` })
            .then((res: any) => {
                if (myGen !== generation) return;

                if (RunningGameStore.getRunningGames().length > 0) {
                    log(`Paused "${questName}" – real game launched before spoofing started.`);
                    notify(`Paused "${questName}" — real game already running.`, "critical", `realgame:${quest.id}`);
                    doJob();
                    return;
                }

                const appData = res.body?.[0];

                if (!appData) {
                    log(`No app data returned for "${questName}" – skipping`);
                    doJob();
                    return;
                }

                const launchInfo = buildFakeGameLaunch(appData);

                const fakeGame: any = {
                    cmdLine: launchInfo.cmdLine,
                    exeName: launchInfo.exeName,
                    exePath: launchInfo.exePath,
                    hidden: false,
                    isLauncher: false,
                    id: applicationId,
                    name: appData.name,
                    pid,
                    pidPath: [pid],
                    processName: appData.name,
                    start: Date.now(),
                };

                const realGetRunningGames = RunningGameStore.getRunningGames;
                const realGetGameForPID = RunningGameStore.getGameForPID;
                const priorGames = realGetRunningGames.call(RunningGameStore);

                let done = false;
                const cleanup = () => {
                    if (done) return;
                    done = true;
                    RunningGameStore.getRunningGames = realGetRunningGames;
                    RunningGameStore.getGameForPID = realGetGameForPID;
                    const currentReal = realGetRunningGames.call(RunningGameStore);
                    FluxDispatcher.dispatch({ type: "RUNNING_GAMES_CHANGE", removed: [fakeGame], added: [], games: currentReal });
                    FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
                };

                RunningGameStore.getRunningGames = () => [...realGetRunningGames.call(RunningGameStore), fakeGame];
                RunningGameStore.getGameForPID = (p: number) => (p === fakeGame.pid ? fakeGame : realGetGameForPID.call(RunningGameStore, p));
                FluxDispatcher.dispatch({
                    type: "RUNNING_GAMES_CHANGE",
                    removed: [],
                    added: [fakeGame],
                    games: [...priorGames, fakeGame]
                });

                const fn = (data: any) => {
                    if (data.questId !== quest.id) return;

                    try {
                        const progress = quest.config.configVersion === 1
                            ? data.userStatus.streamProgressSeconds
                            : Math.floor(data.userStatus.progress.PLAY_ON_DESKTOP.value);

                        log(`[${questName}] Progress: ${progress}/${secondsNeeded}`);

                        if (progress >= secondsNeeded) {
                            markQuestCompleted(questName);
                            scheduleNextJob(myGen, true);
                        }
                    } catch (e) {
                        log(`Error in heartbeat handler for "${questName}":`, e);
                        scheduleNextJob(myGen, true);
                    }
                };

                FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
                activeCleanup = cleanup;
                log(`Spoofed game: ${applicationName} (${detectHostOS()}) – ~${Math.ceil((secondsNeeded - secondsDone) / 60)} min left`);
            })
            .catch((e: any) => {
                if (myGen !== generation) return;
                log(`Failed to fetch app data for "${questName}":`, e);
                doJob();
            });

    } else if (taskName === "STREAM_ON_DESKTOP") {
        if (!isApp) {
            log(`${questName} requires the desktop app – skipping`);
            doJob();
            return;
        }

        if (!SelectedChannelStore.getVoiceChannelId()) {
            log(`Deferred "${questName}" – not in a voice channel.`);
            notify(`Deferred "${questName}" — join a voice channel first.`, "critical", `vc:${quest.id}`);
            doJob();
            return;
        }

        const realFunc = ApplicationStreamingStore.getStreamerActiveStreamMetadata;

        let done = false;
        const cleanup = () => {
            if (done) return;
            done = true;
            ApplicationStreamingStore.getStreamerActiveStreamMetadata = realFunc;
            FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
        };

        ApplicationStreamingStore.getStreamerActiveStreamMetadata = () => ({
            id: applicationId,
            pid,
            sourceName: null
        });

        const fn = (data: any) => {
            if (data.questId !== quest.id) return;

            try {
                const progress = quest.config.configVersion === 1
                    ? data.userStatus.streamProgressSeconds
                    : Math.floor(data.userStatus.progress.STREAM_ON_DESKTOP.value);

                log(`[${questName}] Progress: ${progress}/${secondsNeeded}`);

                if (progress >= secondsNeeded) {
                    markQuestCompleted(questName);
                    scheduleNextJob(myGen, true);
                }
            } catch (e) {
                log(`Error in heartbeat handler for "${questName}":`, e);
                scheduleNextJob(myGen, true);
            }
        };

        FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
        activeCleanup = cleanup;
        log(`Spoofed stream: ${applicationName} – ~${Math.ceil((secondsNeeded - secondsDone) / 60)} min left (need 1+ in VC)`);

    } else if (taskName === "PLAY_ACTIVITY") {
        const channelId = SelectedChannelStore.getVoiceChannelId();
        if (!channelId) {
            log(`Deferred "${questName}" – not in a voice channel.`);
            notify(`Deferred "${questName}" — join a voice channel first.`, "critical", `vc:${quest.id}`);
            doJob();
            return;
        }

        const streamKey = `call:${channelId}:1`;

        (async () => {
            try {
                log(`Activity: ${questName}`);
                while (myGen === generation) {
                    if (!isOnline() || !SelectedChannelStore.getVoiceChannelId()) {
                        log(`Paused "${questName}" – left voice channel or went offline.`);
                        break;
                    }

                    const res = await RestAPI.post({
                        url: `/quests/${quest.id}/heartbeat`,
                        body: { stream_key: streamKey, terminal: false }
                    });
                    const progress = res.body.progress.PLAY_ACTIVITY.value;
                    log(`[${questName}] Progress: ${progress}/${secondsNeeded}`);

                    if (progress >= secondsNeeded) {
                        await RestAPI.post({
                            url: `/quests/${quest.id}/heartbeat`,
                            body: { stream_key: streamKey, terminal: true }
                        });
                        markQuestCompleted(questName);
                        break;
                    }

                    await sleep(randomBetween(18_000, 24_000));
                }
            } catch (e) {
                log(`Error completing "${questName}":`, e);
            }
            scheduleNextJob(myGen, true);
        })();
    }
}

export default definePlugin({
    name: "QuestAutocompleter",
    description: "Automatically completes Discord quests with dynamic daily fetching, safety checks, and 1x background video playback.",
    authors: [{ name: "Seramicx", id: 543577333530099742n }],
    settings,

    start() {
        log("Starting...");
        isConnected = true;
        isNetworkOnline = typeof navigator !== "undefined" ? navigator.onLine : true;

        const onConnectionOpen = () => {
            isConnected = true;
            log("CONNECTION_OPEN – starting new session...");
            startSession();
        };

        const onConnectionResumed = () => {
            isConnected = true;
            log("CONNECTION_RESUMED – resuming...");
            if (isOnline()) syncQueueFromStore();
        };

        const onConnectionLost = () => {
            isConnected = false;
            log("Connection lost – staying silent until reconnected.");
        };

        const onStatusUpdate = () => {
            if (!isOnline()) return;
            setTimeout(() => syncQueueFromStore(), randomBetween(500, 1500));
        };

        const onWindowOnline = () => {
            isNetworkOnline = true;
            log("Network online – resuming...");
            if (isOnline()) syncQueueFromStore();
        };

        const onWindowOffline = () => {
            isNetworkOnline = false;
            log("Network offline – staying silent.");
        };

        FluxDispatcher.subscribe("CONNECTION_OPEN", onConnectionOpen);
        FluxDispatcher.subscribe("CONNECTION_RESUMED", onConnectionResumed);
        FluxDispatcher.subscribe("CONNECTION_CLOSED", onConnectionLost);
        FluxDispatcher.subscribe("CONNECTION_INTERRUPTED", onConnectionLost);
        FluxDispatcher.subscribe("QUEST_USER_STATUS_UPDATE", onStatusUpdate);

        fluxUnsubs = [
            () => FluxDispatcher.unsubscribe("CONNECTION_OPEN", onConnectionOpen),
            () => FluxDispatcher.unsubscribe("CONNECTION_RESUMED", onConnectionResumed),
            () => FluxDispatcher.unsubscribe("CONNECTION_CLOSED", onConnectionLost),
            () => FluxDispatcher.unsubscribe("CONNECTION_INTERRUPTED", onConnectionLost),
            () => FluxDispatcher.unsubscribe("QUEST_USER_STATUS_UPDATE", onStatusUpdate),
        ];

        window.addEventListener("online", onWindowOnline);
        window.addEventListener("offline", onWindowOffline);
        windowUnsubs = [
            () => window.removeEventListener("online", onWindowOnline),
            () => window.removeEventListener("offline", onWindowOffline),
        ];

        startSession();
    },

    stop() {
        log("Stopping...");

        for (const unsub of fluxUnsubs) unsub();
        fluxUnsubs = [];

        for (const unsub of windowUnsubs) unsub();
        windowUnsubs = [];

        shutdown();
    }
});

/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { findByCodeLazy } from "@webpack";
import { FluxDispatcher, RestAPI, RunningGameStore, SelectedChannelStore } from "@webpack/common";

import { notifyQuestRunnerIdle, pauseActivitySpoofForQuest } from "./activitySpoofer";

import {
    getMaxDailyFetches,
    getNextFetchDelayMs,
    getTodayKey,
    incrementDailyQuestCount,
    isDailyQuestCapReached,
    jitterMs,
    loadFetchState,
    randomBetween,
    saveFetchState
} from "./storage";
import type { ActiveQuestProgress } from "./types";
import {
    clearWarnedOnce,
    detectHostOS,
    getActiveFakeGamePid,
    getQuestsStore,
    getSettingsStore,
    getSupportedTask,
    getTaskConfig,
    isCompletable,
    isCompleted,
    isEnrolled,
    log,
    notify,
    nudgeActiveFakeGame,
    refreshQuest,
    sleep,
    startFakeGameSession,
    startFakeStreamSession
} from "./utils";

const BASE_SCAN_INTERVAL_MS = 90_000;
const fetchQuests = findByCodeLazy("QUESTS_FETCH_CURRENT_QUESTS_BEGIN") as () => Promise<unknown>;

let isApp = false;
let isConnected = true;
let isNetworkOnline = typeof navigator !== "undefined" ? navigator.onLine : true;

let processingQuests = false;
let questQueue: any[] = [];
let activeQuestId: string | null = null;
let activeQuestTask: string | null = null;
let activeQuestProgress: ActiveQuestProgress | null = null;
let activeCleanup: (() => void) | null = null;
let scanTimer: ReturnType<typeof setTimeout> | null = null;
let fetchTimer: ReturnType<typeof setTimeout> | null = null;
let nextFetchAt = 0;
let isAutoAccepting = false;

// Separate session timers from active job loops so removing an active quest doesn't stop timers
let sessionGen = 0;
let jobGen = 0;

const manuallyRemoved = new Set<string>();
const deferredInPass = new Set<string>();

export function isOnline(): boolean {
    return isConnected && isNetworkOnline;
}

export function setConnected(connected: boolean) {
    isConnected = connected;
}

export function setNetworkOnline(online: boolean) {
    isNetworkOnline = online;
}

export function getRunnerState() {
    return {
        isOnline: isOnline(),
        activeQuestId,
        activeQuestProgress,
        questQueueIds: questQueue.map(q => q.id),
        queueLength: questQueue.length,
        nextFetchAt,
        manuallyRemovedIds: manuallyRemoved
    };
}

export async function enrollQuest(quest: any): Promise<boolean> {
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

            log(`Enrolled: ${name}`);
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

            log(`Failed to enroll "${name}" (status ${status}):`, body?.message ?? e);
            return false;
        }
    }

    log(`Gave up enrolling "${name}" after ${MAX_RETRIES} rate-limited attempts`);
    return false;
}

export async function directEnroll(quest: any): Promise<boolean> {
    const name = quest.config.messages?.questName ?? quest.id;
    manuallyRemoved.delete(quest.id);
    const ok = await enrollQuest(quest);
    if (ok) {
        notify(`Enrolled in "${name}".`, "success");
        const mySessionGen = sessionGen;
        setTimeout(() => {
            if (mySessionGen === sessionGen && isOnline()) syncQueueFromStore();
        }, 600);
    } else {
        notify(`Failed to enroll in "${name}".`, "critical");
    }
    return ok;
}

export function removeFromQueue(questId: string) {
    const store = getQuestsStore();
    const name = store?.quests?.get(questId)?.config?.messages?.questName ?? questId;
    manuallyRemoved.add(questId);

    const beforeLen = questQueue.length;
    questQueue = questQueue.filter(q => q.id !== questId);

    if (activeQuestId === questId) {
        jobGen++;
        activeCleanup?.();
        activeCleanup = null;
        activeQuestId = null;
        activeQuestProgress = null;
        processingQuests = false;
        log(`Removed active quest from queue: ${name}`);
        notify(`Removed "${name}" from queue.`);
        doJob();
        return;
    }

    if (questQueue.length < beforeLen) {
        log(`Removed queued quest: ${name}`);
        notify(`Removed "${name}" from queue.`);
    }
}

export function requeueQuest(quest: any) {
    manuallyRemoved.delete(quest.id);
    syncQueueFromStore();
}

async function autoAcceptAvailableQuests(): Promise<boolean> {
    if (isAutoAccepting) return false;
    const s = getSettingsStore();
    if (!s.autoAcceptQuests || !isOnline()) return false;
    if (isDailyQuestCapReached(s.maxDailyQuests)) return false;

    const store = getQuestsStore();
    if (!store?.quests) return false;

    const unaccepted = [...store.quests.values()].filter((q: any) =>
        !isEnrolled(q) && !isCompleted(q) && isCompletable(q) && !manuallyRemoved.has(q.id)
    );

    if (unaccepted.length === 0) return false;

    isAutoAccepting = true;
    try {
        log(`Auto-accepting ${unaccepted.length} quest(s)...`);
        let enrolledAny = false;

        for (const q of unaccepted) {
            if (!isOnline()) break;
            const ok = await enrollQuest(q);
            if (ok) enrolledAny = true;
            await sleep(randomBetween(3000, 6500));
        }

        return enrolledAny;
    } finally {
        isAutoAccepting = false;
    }
}

export function syncQueueFromStore() {
    if (!isOnline()) return;
    const s = getSettingsStore();
    if (isDailyQuestCapReached(s.maxDailyQuests)) {
        const cap = Math.round(s.maxDailyQuests ?? 3);
        notify(`Daily quest cap (${cap}) reached for today.`, undefined, `cap:${getTodayKey()}`);
        return;
    }

    const store = getQuestsStore();
    if (!store?.quests) return;

    const enrolled = [...store.quests.values()].filter((q: any) =>
        isEnrolled(q) && !isCompleted(q) && isCompletable(q) && !manuallyRemoved.has(q.id)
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

export async function scan(verbose = false): Promise<string> {
    if (!isOnline()) {
        if (verbose) log("Scan skipped: offline.");
        return "Offline — scan skipped.";
    }

    let summary = "Scan complete.";
    const store = getQuestsStore();
    if (!store?.quests) {
        if (verbose) log("Scan: QuestsStore not loaded yet.");
        summary = "Quests store not loaded yet. Open Discover → Quests once.";
    } else {
        const all = [...store.quests.values()];
        const active = all.filter((q: any) => new Date(q.config.expiresAt).getTime() > Date.now());
        const completable = active.filter(isCompletable);
        const enrolled = completable.filter(isEnrolled);
        const unaccepted = completable.filter((q: any) => !isEnrolled(q) && !isCompleted(q));
        summary = `${active.length} active • ${completable.length} supported • ${enrolled.length} enrolled • ${unaccepted.length} unaccepted`;
        if (verbose) {
            log(`Scan: ${active.length} active quests (${completable.length} supported, ${enrolled.length} enrolled, ${unaccepted.length} unaccepted).`);
        }
    }

    const newlyEnrolled = await autoAcceptAvailableQuests();
    if (newlyEnrolled) await sleep(randomBetween(1200, 2500));
    syncQueueFromStore();
    return summary;
}

async function fetchNewQuests() {
    if (!isOnline()) return;

    const s = getSettingsStore();
    const state = loadFetchState();
    const maxFetches = getMaxDailyFetches(s.maxDailyFetches);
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

function scheduleNextScan(mySessionGen: number) {
    if (mySessionGen !== sessionGen) return;
    if (scanTimer !== null) clearTimeout(scanTimer);

    scanTimer = setTimeout(async () => {
        if (mySessionGen !== sessionGen) return;
        if (isOnline()) await scan();
        scheduleNextScan(mySessionGen);
    }, jitterMs(BASE_SCAN_INTERVAL_MS, 0.25));
}

function scheduleNextFetch(mySessionGen: number) {
    if (mySessionGen !== sessionGen) return;
    if (fetchTimer !== null) {
        clearTimeout(fetchTimer);
        fetchTimer = null;
    }

    const s = getSettingsStore();
    const state = loadFetchState();
    const maxFetches = getMaxDailyFetches(s.maxDailyFetches);
    const delayMs = getNextFetchDelayMs(state, maxFetches);
    if (delayMs === null) {
        nextFetchAt = 0;
        log(`Daily fetch budget reached (${state.count}/${maxFetches}); staying silent until tomorrow.`);
        return;
    }

    nextFetchAt = Date.now() + delayMs;
    log(`Next quest fetch scheduled in ~${Math.round(delayMs / 60_000)} min.`);
    fetchTimer = setTimeout(async () => {
        if (mySessionGen !== sessionGen) return;
        if (isOnline()) {
            await fetchNewQuests();
        }
        scheduleNextFetch(mySessionGen);
    }, delayMs);
}

export function shutdown() {
    sessionGen++;
    jobGen++;

    activeCleanup?.();
    activeCleanup = null;
    activeQuestId = null;
    activeQuestTask = null;
    activeQuestProgress = null;
    processingQuests = false;
    questQueue = [];
    deferredInPass.clear();
    nextFetchAt = 0;
    isAutoAccepting = false;

    if (scanTimer !== null) {
        clearTimeout(scanTimer);
        scanTimer = null;
    }
    if (fetchTimer !== null) {
        clearTimeout(fetchTimer);
        fetchTimer = null;
    }
    notifyQuestRunnerIdle();
}

export function startSession() {
    shutdown();
    clearWarnedOnce();

    const mySessionGen = sessionGen;
    isApp = typeof (window as any).DiscordNative !== "undefined";

    log(`Session started (isApp = ${isApp}, online = ${isOnline()})`);

    if (isOnline()) {
        scan(true);
    }
    scheduleNextScan(mySessionGen);
    scheduleNextFetch(mySessionGen);
}

function scheduleNextJob(myJobGen: number, withCooldown = false) {
    if (myJobGen !== jobGen) return;
    if (!withCooldown || questQueue.length === 0) {
        doJob();
        return;
    }

    const cooldown = randomBetween(15_000, 45_000);
    setTimeout(() => {
        if (myJobGen === jobGen) doJob();
    }, cooldown);
}

function markQuestCompleted(questName: string) {
    incrementDailyQuestCount();
    log(`Completed: ${questName}`);
    notify(`Completed "${questName}" — ready to claim!`, "success");
}

function deferQuest(quest: any, logMsg: string, toastMsg: string, toastKey: string) {
    log(logMsg);
    notify(toastMsg, "critical", toastKey);
    deferredInPass.add(quest.id);
    if (!questQueue.some(q => q.id === quest.id)) {
        questQueue.push(quest);
    }
    doJob();
}

export function onQuestRunningGamesChanged() {
    if (!activeQuestId || activeQuestTask !== "PLAY_ON_DESKTOP") return;
    const fakePid = getActiveFakeGamePid();
    const realGames = (RunningGameStore?.getRunningGames?.() ?? []).filter((g: any) => g.pid !== fakePid);
    if (realGames.length === 0) return;

    const quest = getQuestsStore()?.quests?.get(activeQuestId);
    const questName = quest?.config?.messages?.questName ?? activeQuestId;
    jobGen++;
    activeCleanup?.();
    activeCleanup = null;
    activeQuestId = null;
    activeQuestTask = null;
    activeQuestProgress = null;

    if (quest) {
        deferQuest(
            quest,
            `Paused "${questName}" – real game launched (${realGames[0]?.name ?? "unknown"}). Moved to end of queue.`,
            `Paused "${questName}" — real game running; moved to end of queue.`,
            `realgame:${quest.id}`
        );
    } else {
        doJob();
    }
}

export function resumeDeferredOnVoiceJoin() {
    if (!isOnline() || processingQuests || questQueue.length === 0) return;
    if (SelectedChannelStore.getVoiceChannelId()) {
        deferredInPass.clear();
        doJob();
    }
}

export function doJob() {
    activeCleanup?.();
    activeCleanup = null;
    activeQuestId = null;
    activeQuestTask = null;
    activeQuestProgress = null;

    const s = getSettingsStore();
    if (!isOnline() || isDailyQuestCapReached(s.maxDailyQuests)) {
        processingQuests = false;
        notifyQuestRunnerIdle();
        return;
    }

    if (questQueue.length === 0) {
        processingQuests = false;
        deferredInPass.clear();
        log("All queued quests done.");
        notifyQuestRunnerIdle();
        return;
    }

    if (questQueue.every(q => deferredInPass.has(q.id))) {
        processingQuests = false;
        deferredInPass.clear();
        log("Remaining queued quests are waiting (join a voice channel or close running game).");
        notifyQuestRunnerIdle();
        return;
    }

    const queued = questQueue.shift()!;
    if (manuallyRemoved.has(queued.id)) {
        doJob();
        return;
    }

    const quest = refreshQuest(queued);
    if (isCompleted(quest) || !isCompletable(quest)) {
        doJob();
        return;
    }

    processingQuests = true;
    activeQuestId = quest.id;
    jobGen++;
    pauseActivitySpoofForQuest();

    try {
        startQuest(quest, jobGen);
    } catch (e) {
        log(`Failed to start "${quest.config.messages?.questName}":`, e);
        doJob();
    }
}

function startQuest(quest: any, myJobGen: number) {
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

    activeQuestProgress = { done: Math.floor(secondsDone), total: secondsNeeded, task: taskName };
    activeQuestTask = taskName;

    if (taskName === "WATCH_VIDEO") {
        let lastTick = Date.now();
        let completed = false;

        (async () => {
            try {
                log(`Playing video silently in background: ${questName} (~${Math.ceil((secondsNeeded - secondsDone) / 60)} min left)`);
                while (myJobGen === jobGen && secondsDone < secondsNeeded) {
                    const waitMs = randomBetween(10_000, 15_000);
                    await sleep(waitMs);
                    if (myJobGen !== jobGen) return;

                    const now = Date.now();
                    if (!isOnline()) {
                        lastTick = now;
                        continue;
                    }

                    const rawElapsed = (now - lastTick) / 1000;
                    const cappedElapsed = Math.min(rawElapsed, (waitMs / 1000) + 2);
                    lastTick = now;

                    secondsDone = Math.min(secondsNeeded, secondsDone + cappedElapsed);
                    activeQuestProgress = { done: Math.floor(secondsDone), total: secondsNeeded, task: taskName };
    activeQuestTask = taskName;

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

                if (myJobGen !== jobGen) return;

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
            scheduleNextJob(myJobGen, true);
        })();

    } else if (taskName === "PLAY_ON_DESKTOP") {
        if (!isApp) {
            log(`${questName} requires the desktop app – skipping`);
            doJob();
            return;
        }

        const realGamesNow = (RunningGameStore?.getRunningGames?.() ?? []).filter((g: any) => g.pid !== getActiveFakeGamePid());
        if (realGamesNow.length > 0) {
            deferQuest(
                quest,
                `Paused "${questName}" – real game already running (${realGamesNow[0]?.name ?? "unknown"}). Moved to end of queue.`,
                `Paused "${questName}" — real game running; moved to end of queue.`,
                `realgame:${quest.id}`
            );
            return;
        }

        RestAPI.get({ url: `/applications/public?application_ids=${applicationId}` })
            .then((res: any) => {
                if (myJobGen !== jobGen) return;

                const realGamesLater = (RunningGameStore?.getRunningGames?.() ?? []).filter((g: any) => g.pid !== getActiveFakeGamePid());
                if (realGamesLater.length > 0) {
                    deferQuest(
                        quest,
                        `Paused "${questName}" – real game launched before spoofing started. Moved to end of queue.`,
                        `Paused "${questName}" — real game running; moved to end of queue.`,
                        `realgame:${quest.id}`
                    );
                    return;
                }

                const appData = res.body?.[0];
                if (!appData) {
                    log(`No app data returned for "${questName}" – skipping`);
                    doJob();
                    return;
                }

                const fakeSession = startFakeGameSession(appData, pid);

                let done = false;
                let lastHeartbeatAt = Date.now();
                let stalls = 0;

                const cleanup = () => {
                    if (done) return;
                    done = true;
                    clearInterval(watchdog);
                    fakeSession.stop();
                    FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
                    FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_FAILURE", onFail);
                };

                const onFail = (data: any) => {
                    if (myJobGen !== jobGen || data?.questId !== quest.id) return;
                    log(`Heartbeat failed for "${questName}" – will retry/recover.`);
                };

                const fn = (data: any) => {
                    if (myJobGen !== jobGen || data.questId !== quest.id) return;
                    lastHeartbeatAt = Date.now();
                    stalls = 0;

                    try {
                        const progress = quest.config.configVersion === 1
                            ? Math.floor(data.userStatus?.streamProgressSeconds ?? 0)
                            : Math.floor(data.userStatus?.progress?.PLAY_ON_DESKTOP?.value ?? 0);

                        activeQuestProgress = { done: progress, total: secondsNeeded, task: taskName };
                        log(`[${questName}] Progress: ${progress}/${secondsNeeded}`);

                        if (progress >= secondsNeeded) {
                            markQuestCompleted(questName);
                            scheduleNextJob(myJobGen, true);
                        }
                    } catch (e) {
                        log(`Error in heartbeat handler for "${questName}":`, e);
                        scheduleNextJob(myJobGen, true);
                    }
                };

                const watchdog = setInterval(() => {
                    if (done || myJobGen !== jobGen) {
                        clearInterval(watchdog);
                        return;
                    }
                    if (!isOnline()) {
                        lastHeartbeatAt = Date.now();
                        return;
                    }
                    const latest = refreshQuest(quest);
                    if (isCompleted(latest)) {
                        markQuestCompleted(questName);
                        scheduleNextJob(myJobGen, true);
                        return;
                    }
                    if (Date.now() - lastHeartbeatAt < 120_000) return;
                    stalls++;
                    if (stalls <= 2) {
                        log(`No heartbeat for "${questName}" (attempt ${stalls}/2) – nudging Discord...`);
                        nudgeActiveFakeGame();
                        lastHeartbeatAt = Date.now();
                    } else {
                        deferQuest(
                            quest,
                            `Quest "${questName}" stalled (no heartbeats). Moved to end of queue.`,
                            `"${questName}" stalled with no heartbeats — moved to end of queue.`,
                            `stall:${quest.id}`
                        );
                    }
                }, 60_000);

                FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
                FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_FAILURE", onFail);
                activeCleanup = cleanup;
                log(`Spoofed game: ${applicationName} (${detectHostOS()}) – ~${Math.ceil((secondsNeeded - secondsDone) / 60)} min left`);
            })
            .catch((e: any) => {
                if (myJobGen !== jobGen) return;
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
            deferQuest(
                quest,
                `Deferred "${questName}" – join a voice channel first. Moved to end of queue.`,
                `Join a voice channel for "${questName}" — moved to end of queue.`,
                `vc:${quest.id}`
            );
            return;
        }

        const streamSession = startFakeStreamSession(applicationId, pid);

        let done = false;
        let lastHeartbeatAt = Date.now();
        let stalls = 0;

        const cleanup = () => {
            if (done) return;
            done = true;
            clearInterval(watchdog);
            streamSession.stop();
            FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
            FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_FAILURE", onFail);
        };

        const onFail = (data: any) => {
            if (myJobGen !== jobGen || data?.questId !== quest.id) return;
            log(`Heartbeat failed for "${questName}" – will retry/recover.`);
        };

        const fn = (data: any) => {
            if (myJobGen !== jobGen || data.questId !== quest.id) return;
            lastHeartbeatAt = Date.now();
            stalls = 0;

            try {
                const progress = quest.config.configVersion === 1
                    ? Math.floor(data.userStatus?.streamProgressSeconds ?? 0)
                    : Math.floor(data.userStatus?.progress?.STREAM_ON_DESKTOP?.value ?? 0);

                activeQuestProgress = { done: progress, total: secondsNeeded, task: taskName };
                log(`[${questName}] Progress: ${progress}/${secondsNeeded}`);

                if (progress >= secondsNeeded) {
                    markQuestCompleted(questName);
                    scheduleNextJob(myJobGen, true);
                }
            } catch (e) {
                log(`Error in heartbeat handler for "${questName}":`, e);
                scheduleNextJob(myJobGen, true);
            }
        };

        const watchdog = setInterval(() => {
            if (done || myJobGen !== jobGen) {
                clearInterval(watchdog);
                return;
            }
            if (!isOnline() || !SelectedChannelStore.getVoiceChannelId()) {
                lastHeartbeatAt = Date.now();
                return;
            }
            const latest = refreshQuest(quest);
            if (isCompleted(latest)) {
                markQuestCompleted(questName);
                scheduleNextJob(myJobGen, true);
                return;
            }
            if (Date.now() - lastHeartbeatAt < 120_000) return;
            stalls++;
            if (stalls >= 3) {
                deferQuest(
                    quest,
                    `Stream quest "${questName}" stalled (no heartbeats). Moved to end of queue.`,
                    `"${questName}" stalled with no heartbeats — moved to end of queue.`,
                    `stall:${quest.id}`
                );
            } else {
                log(`No stream heartbeat for "${questName}" (${stalls}/2) – waiting...`);
                lastHeartbeatAt = Date.now();
            }
        }, 60_000);

        FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", fn);
        FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_FAILURE", onFail);
        activeCleanup = cleanup;
        log(`Spoofed stream: ${applicationName} – ~${Math.ceil((secondsNeeded - secondsDone) / 60)} min left (need 1+ in VC)`);

    } else if (taskName === "PLAY_ACTIVITY") {
        const channelId = SelectedChannelStore.getVoiceChannelId();
        if (!channelId) {
            deferQuest(
                quest,
                `Deferred "${questName}" – join a voice channel first. Moved to end of queue.`,
                `Join a voice channel for "${questName}" — moved to end of queue.`,
                `vc:${quest.id}`
            );
            return;
        }

        const streamKey = `call:${channelId}:1`;

        (async () => {
            let leftVc = false;
            try {
                log(`Activity: ${questName}`);
                while (myJobGen === jobGen) {
                    if (!isOnline() || !SelectedChannelStore.getVoiceChannelId()) {
                        leftVc = true;
                        break;
                    }

                    const res = await RestAPI.post({
                        url: `/quests/${quest.id}/heartbeat`,
                        body: { stream_key: streamKey, terminal: false }
                    });
                    const progress = res.body?.progress?.PLAY_ACTIVITY?.value ?? 0;
                    activeQuestProgress = { done: Math.floor(progress), total: secondsNeeded, task: taskName };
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
            if (myJobGen !== jobGen) return;
            if (leftVc) {
                deferQuest(
                    quest,
                    `Paused "${questName}" – left voice channel. Moved to end of queue.`,
                    `Join a voice channel to resume "${questName}" — moved to end of queue.`,
                    `vc:${quest.id}`
                );
                return;
            }
            scheduleNextJob(myJobGen, true);
        })();
    }
}

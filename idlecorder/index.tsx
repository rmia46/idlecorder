/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import { FluxDispatcher } from "@webpack/common";

import {
    onActivityRunningGamesChanged,
    onActivityVoiceStateUpdate,
    setActivityOnline,
    shutdownActivitySpoofer
} from "./activitySpoofer";
import { QuestPanel } from "./QuestPanel";
import { isOnline, onQuestRunningGamesChanged, resumeDeferredOnVoiceJoin, scan, setConnected, setNetworkOnline, shutdown, startSession, syncQueueFromStore } from "./runner";
import { DEFAULT_ACTIVITY_CONFIG, randomBetween } from "./storage";
import type { ActivitySpoofConfig, DailyActivityState, DailyFetchState, DailyQuestState, FavoriteGame } from "./types";
import { checkForUpdates } from "./updater";
import { bindSettingsStore, log } from "./utils";

const settings = definePluginSettings({
    panel: {
        type: OptionType.COMPONENT,
        component: () => <QuestPanel settings={settings} />
    },
    autoAcceptQuests: {
        type: OptionType.BOOLEAN,
        description: "Automatically accept all available quests",
        default: false,
        hidden: true,
        restartNeeded: false,
        onChange: (val: boolean) => {
            if (val) scan(true);
        }
    },
    maxDailyFetches: {
        type: OptionType.NUMBER,
        description: "Maximum quest list fetches per day over an online session (1 to 3)",
        default: 2,
        hidden: true,
        restartNeeded: false
    },
    maxDailyQuests: {
        type: OptionType.NUMBER,
        description: "Maximum quests to complete per day (0 = unlimited)",
        default: 3,
        hidden: true,
        restartNeeded: false
    },
    enableWatchVideo: {
        type: OptionType.BOOLEAN,
        description: "Allow WATCH_VIDEO quests (1x silent background playback)",
        default: true,
        hidden: true,
        restartNeeded: false,
        onChange: (val: boolean) => {
            if (val) syncQueueFromStore();
        }
    },
    enablePlayOnDesktop: {
        type: OptionType.BOOLEAN,
        description: "Allow PLAY_ON_DESKTOP quests (paused if a real game is running)",
        default: true,
        hidden: true,
        restartNeeded: false,
        onChange: (val: boolean) => {
            if (val) syncQueueFromStore();
        }
    },
    enableStreamOnDesktop: {
        type: OptionType.BOOLEAN,
        description: "Allow STREAM_ON_DESKTOP quests (requires active voice channel)",
        default: true,
        hidden: true,
        restartNeeded: false,
        onChange: (val: boolean) => {
            if (val) syncQueueFromStore();
        }
    },
    enablePlayActivity: {
        type: OptionType.BOOLEAN,
        description: "Allow PLAY_ACTIVITY quests (requires active voice channel)",
        default: true,
        hidden: true,
        restartNeeded: false,
        onChange: (val: boolean) => {
            if (val) syncQueueFromStore();
        }
    },
    showNotifications: {
        type: OptionType.BOOLEAN,
        description: "Show toast notifications for completed quests and safety warnings",
        default: true,
        hidden: true,
        restartNeeded: false
    },
    logProgress: {
        type: OptionType.BOOLEAN,
        description: "Log quest completion progress to console",
        default: true,
        hidden: true,
        restartNeeded: false
    },
    favoriteGames: {
        type: OptionType.CUSTOM,
        default: [] as FavoriteGame[]
    },
    activityConfig: {
        type: OptionType.CUSTOM,
        default: { ...DEFAULT_ACTIVITY_CONFIG } as ActivitySpoofConfig
    },
    activityDaily: {
        type: OptionType.CUSTOM,
        default: { date: "", minutesUsed: 0, lastGameId: null, todayGameIds: [] } as DailyActivityState
    },
    fetchState: {
        type: OptionType.CUSTOM,
        default: { date: "", count: 0, lastFetchAt: 0 } as DailyFetchState
    },
    questState: {
        type: OptionType.CUSTOM,
        default: { date: "", count: 0 } as DailyQuestState
    }
});

let fluxUnsubs: (() => void)[] = [];
let windowUnsubs: (() => void)[] = [];
let pendingTimers: Set<ReturnType<typeof setTimeout>> = new Set();

function scheduleTemp(fn: () => void, delayMs: number) {
    const id = setTimeout(() => {
        pendingTimers.delete(id);
        fn();
    }, delayMs);
    pendingTimers.add(id);
}

export default definePlugin({
    name: "Idlecorder",
    description: "Discord quest autocompleter and realistic activity presence spoofer with dynamic daily limits, safety checks, and 1x background video playback.",
    authors: [{ name: "rmia46", id: 1337063538639765539n }],
    settings,

    start() {
        bindSettingsStore(settings.store);
        log("Starting...");
        setConnected(true);
        setNetworkOnline(typeof navigator !== "undefined" ? navigator.onLine : true);

        const onConnectionOpen = () => {
            setConnected(true);
            log("CONNECTION_OPEN – starting new session...");
            startSession();
            setActivityOnline(isOnline());
        };

        const onConnectionResumed = () => {
            setConnected(true);
            log("CONNECTION_RESUMED – resuming...");
            if (isOnline()) syncQueueFromStore();
            setActivityOnline(isOnline());
        };

        const onConnectionLost = () => {
            setConnected(false);
            log("Connection lost – staying silent until reconnected.");
            setActivityOnline(false);
        };

        const onStatusUpdate = () => {
            if (!isOnline()) return;
            scheduleTemp(() => syncQueueFromStore(), randomBetween(500, 1500));
        };

        const onQuestsFetched = () => {
            if (!isOnline()) return;
            scheduleTemp(() => scan(), randomBetween(800, 2000));
        };

        const onVoiceStateUpdates = () => {
            resumeDeferredOnVoiceJoin();
            onActivityVoiceStateUpdate();
        };

        const onRunningGamesChange = () => {
            onQuestRunningGamesChanged();
            onActivityRunningGamesChanged();
        };

        const onWindowOnline = () => {
            setNetworkOnline(true);
            log("Network online – resuming...");
            if (isOnline()) syncQueueFromStore();
            setActivityOnline(isOnline());
        };

        const onWindowOffline = () => {
            setNetworkOnline(false);
            log("Network offline – staying silent.");
            setActivityOnline(false);
        };

        FluxDispatcher.subscribe("CONNECTION_OPEN", onConnectionOpen);
        FluxDispatcher.subscribe("CONNECTION_RESUMED", onConnectionResumed);
        FluxDispatcher.subscribe("CONNECTION_CLOSED", onConnectionLost);
        FluxDispatcher.subscribe("CONNECTION_INTERRUPTED", onConnectionLost);
        FluxDispatcher.subscribe("QUEST_USER_STATUS_UPDATE", onStatusUpdate);
        FluxDispatcher.subscribe("QUESTS_FETCH_CURRENT_QUESTS_SUCCESS", onQuestsFetched);
        FluxDispatcher.subscribe("VOICE_STATE_UPDATES", onVoiceStateUpdates);
        FluxDispatcher.subscribe("RUNNING_GAMES_CHANGE", onRunningGamesChange);

        fluxUnsubs = [
            () => FluxDispatcher.unsubscribe("CONNECTION_OPEN", onConnectionOpen),
            () => FluxDispatcher.unsubscribe("CONNECTION_RESUMED", onConnectionResumed),
            () => FluxDispatcher.unsubscribe("CONNECTION_CLOSED", onConnectionLost),
            () => FluxDispatcher.unsubscribe("CONNECTION_INTERRUPTED", onConnectionLost),
            () => FluxDispatcher.unsubscribe("QUEST_USER_STATUS_UPDATE", onStatusUpdate),
            () => FluxDispatcher.unsubscribe("QUESTS_FETCH_CURRENT_QUESTS_SUCCESS", onQuestsFetched),
            () => FluxDispatcher.unsubscribe("VOICE_STATE_UPDATES", onVoiceStateUpdates),
            () => FluxDispatcher.unsubscribe("RUNNING_GAMES_CHANGE", onRunningGamesChange),
        ];

        window.addEventListener("online", onWindowOnline);
        window.addEventListener("offline", onWindowOffline);
        windowUnsubs = [
            () => window.removeEventListener("online", onWindowOnline),
            () => window.removeEventListener("offline", onWindowOffline),
        ];

        startSession();
        setActivityOnline(isOnline());
        if (isOnline()) {
            scheduleTemp(() => { void checkForUpdates(false); }, randomBetween(8_000, 15_000));
        }
    },

    stop() {
        log("Stopping...");

        for (const unsub of fluxUnsubs) unsub();
        fluxUnsubs = [];

        for (const id of pendingTimers) clearTimeout(id);
        pendingTimers.clear();

        for (const unsub of windowUnsubs) unsub();
        windowUnsubs = [];

        shutdownActivitySpoofer();
        shutdown();
    }
});

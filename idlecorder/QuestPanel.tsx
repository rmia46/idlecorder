/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Switch } from "@components/Switch";
import { React, showToast, TextInput, useEffect, useMemo, useState } from "@webpack/common";

import { getActivitySpoofState } from "./activitySpoofer";
import { ActivitySpoofTab } from "./ActivitySpoofTab";
import { directEnroll, getRunnerState, removeFromQueue, requeueQuest, scan } from "./runner";
import { getMaxDailyFetches, loadDailyQuestCount, loadFetchState, resetDailyCounters } from "./storage";
import { type LogEntry, PLUGIN_VERSION } from "./types";
import { checkForUpdates, getOneLineUpdateCommand, getUpdateState } from "./updater";
import { clearLogs, formatLogsText, getAnyTaskName, getQuestsStore, getTaskConfig, isCompletable, isCompleted, isEnrolled, recentLogs } from "./utils";

type MainTab = "quests" | "spoof" | "settings" | "logs";
type QuestSubTab = "unclaimed" | "claimed";
type LogFilter = "all" | "Quest" | "Spoof" | "warn_err";

interface QuestPanelProps {
    settings: {
        use: () => Record<string, any>;
        store: Record<string, any>;
    };
}

function TabButton({ active, label, onClick }: { active: boolean; label: string; onClick: () => void; }) {
    return (
        <button
            type="button"
            onClick={onClick}
            style={{
                padding: "6px 12px",
                borderRadius: "6px",
                border: "none",
                cursor: "pointer",
                fontSize: "13px",
                fontWeight: 600,
                background: active ? "var(--brand-500)" : "var(--background-secondary-alt)",
                color: active ? "var(--white-500, #fff)" : "var(--text-normal)",
                transition: "background 0.15s ease"
            }}
        >
            {label}
        </button>
    );
}

function ToggleRow({
    label,
    description,
    checked,
    onChange
}: {
    label: string;
    description: string;
    checked: boolean;
    onChange: (val: boolean) => void;
}) {
    return (
        <div style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            padding: "9px 12px",
            borderRadius: "6px",
            background: "var(--background-secondary-alt)"
        }}>
            <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>{label}</div>
                <div style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "1px" }}>{description}</div>
            </div>
            <Switch checked={checked} onChange={onChange} />
        </div>
    );
}

function NumberRow({
    label,
    description,
    value,
    min,
    max,
    onChange
}: {
    label: string;
    description: string;
    value: number;
    min: number;
    max?: number;
    onChange: (val: number) => void;
}) {
    const [draft, setDraft] = useState(String(value));

    useEffect(() => {
        setDraft(String(value));
    }, [value]);

    return (
        <div style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            padding: "9px 12px",
            borderRadius: "6px",
            background: "var(--background-secondary-alt)"
        }}>
            <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>{label}</div>
                <div style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "1px" }}>{description}</div>
            </div>
            <div style={{ width: "80px", flexShrink: 0 }}>
                <TextInput
                    type="number"
                    value={draft}
                    onChange={(raw: string) => {
                        setDraft(raw);
                        const parsed = Number(raw);
                        if (!Number.isFinite(parsed)) return;
                        const clamped = max != null ? Math.min(max, Math.max(min, Math.round(parsed))) : Math.max(min, Math.round(parsed));
                        onChange(clamped);
                    }}
                />
            </div>
        </div>
    );
}

function QuotaCard({
    label,
    value,
    subtitle,
    pct,
    warn
}: {
    label: string;
    value: string;
    subtitle: string;
    pct: number | null;
    warn?: boolean;
}) {
    return (
        <div style={{
            display: "flex",
            flexDirection: "column",
            gap: "4px",
            padding: "10px 12px",
            borderRadius: "6px",
            background: "var(--background-secondary)"
        }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px" }}>
                <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-muted)" }}>{label}</span>
                <span style={{ fontSize: "13px", fontWeight: 700, color: warn ? "var(--status-warning)" : "var(--text-normal)" }}>{value}</span>
            </div>
            {pct != null && (
                <div style={{ height: "4px", borderRadius: "2px", background: "var(--background-modifier-accent)", overflow: "hidden" }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: warn ? "var(--status-warning)" : "var(--brand-500)", transition: "width 0.3s ease" }} />
                </div>
            )}
            <div style={{ fontSize: "11px", color: warn ? "var(--status-warning)" : "var(--text-muted)" }}>{subtitle}</div>
        </div>
    );
}

function QuestCard({
    quest,
    runner,
    enrollingId,
    onEnroll,
    onRemove,
    onRequeue
}: {
    quest: any;
    runner: ReturnType<typeof getRunnerState>;
    enrollingId: string | null;
    onEnroll: (q: any) => void;
    onRemove: (id: string) => void;
    onRequeue: (q: any) => void;
}) {
    const name = quest.config.messages?.questName ?? quest.id;
    const task = getAnyTaskName(quest);
    const target = getTaskConfig(quest)?.tasks?.[task]?.target ?? 0;
    const isActive = quest.id === runner.activeQuestId;
    const isQueued = runner.questQueueIds.includes(quest.id);
    const isRemoved = runner.manuallyRemovedIds.has(quest.id);
    const completable = isCompletable(quest);
    const enrolled = isEnrolled(quest);
    const completed = isCompleted(quest);

    const done = completed
        ? target
        : isActive && runner.activeQuestProgress
            ? runner.activeQuestProgress.done
            : Math.floor(quest.userStatus?.progress?.[task]?.value ?? 0);
    const pct = target > 0 ? Math.min(100, Math.round((done / target) * 100)) : 0;

    let badge = "Not Enrolled";
    let badgeColor = "var(--text-muted)";
    if (completed) {
        badge = quest.userStatus?.claimedAt ? "Claimed" : "Ready to Claim";
        badgeColor = "var(--status-positive)";
    } else if (isActive) {
        badge = "Active";
        badgeColor = "var(--brand-500)";
    } else if (isQueued) {
        badge = "Queued";
        badgeColor = "var(--status-warning)";
    } else if (isRemoved) {
        badge = "Removed";
        badgeColor = "var(--text-muted)";
    } else if (enrolled) {
        badge = completable ? "Enrolled" : "Disabled/Unsupported";
    } else if (!completable) {
        badge = "Unsupported";
    }

    return (
        <div style={{
            padding: "10px 12px",
            borderRadius: "6px",
            background: "var(--background-secondary-alt)"
        }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px" }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{
                        fontSize: "13px",
                        fontWeight: 500,
                        color: "var(--text-normal)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis"
                    }}>
                        {name}
                    </div>
                    <div style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "2px" }}>
                        {task} • {done}/{target}s ({pct}%) • <span style={{ fontWeight: 600, color: badgeColor }}>{badge}</span>
                    </div>
                </div>
                <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
                    {!enrolled && !completed && completable && (
                        <Button
                            size="xs"
                            variant="primary"
                            disabled={enrollingId === quest.id}
                            onClick={() => onEnroll(quest)}
                        >
                            {enrollingId === quest.id ? "Enrolling..." : "Enroll"}
                        </Button>
                    )}
                    {(isActive || isQueued) && (
                        <Button size="xs" variant="dangerSecondary" onClick={() => onRemove(quest.id)}>
                            Remove
                        </Button>
                    )}
                    {enrolled && !completed && isRemoved && completable && (
                        <Button size="xs" variant="secondary" onClick={() => onRequeue(quest)}>
                            Re-queue
                        </Button>
                    )}
                </div>
            </div>
            {target > 0 && (
                <div style={{
                    marginTop: "7px",
                    height: "4px",
                    borderRadius: "2px",
                    background: "var(--background-modifier-accent)",
                    overflow: "hidden"
                }}>
                    <div style={{
                        width: `${pct}%`,
                        height: "100%",
                        background: completed ? "var(--status-positive)" : "var(--brand-500)",
                        transition: "width 0.3s ease"
                    }} />
                </div>
            )}
        </div>
    );
}

const LEVEL_COLORS: Record<LogEntry["level"], string> = {
    info: "var(--text-muted)",
    ok: "var(--status-positive)",
    warn: "var(--status-warning)",
    err: "var(--status-danger)"
};

export function QuestPanel({ settings }: QuestPanelProps) {
    const [mainTab, setMainTab] = useState<MainTab>("quests");
    const [questSubTab, setQuestSubTab] = useState<QuestSubTab>("unclaimed");
    const [logFilter, setLogFilter] = useState<LogFilter>("all");
    const [tick, setTick] = useState(0);
    const [enrollingId, setEnrollingId] = useState<string | null>(null);
    const [scanning, setScanning] = useState(false);
    const [checkingUpdate, setCheckingUpdate] = useState(false);

    const storeValues = settings.use();
    const runner = getRunnerState();
    const spoofState = getActivitySpoofState();
    const update = getUpdateState();

    // Pause polling on Settings tab when nothing is running to avoid overhead
    useEffect(() => {
        if (mainTab === "settings" && !runner.activeQuestId && spoofState.status !== "playing") return;
        const id = setInterval(() => setTick(t => t + 1), 1000);
        return () => clearInterval(id);
    }, [mainTab, runner.activeQuestId, spoofState.status]);

    const { unclaimedQuests, claimedQuests } = useMemo(() => {
        const store = getQuestsStore();
        const allQuests: any[] = store?.quests ? [...store.quests.values()] : [];
        const now = Date.now();
        const activeQuests = allQuests.filter(q => new Date(q.config.expiresAt).getTime() > now);

        const unclaimed: any[] = [];
        const claimed: any[] = [];

        for (const q of activeQuests) {
            if (q.userStatus?.claimedAt) claimed.push(q);
            else unclaimed.push(q);
        }

        const priority = (q: any) => {
            if (q.id === runner.activeQuestId) return 0;
            if (runner.questQueueIds.includes(q.id)) return 1;
            if (isCompleted(q)) return 2;
            if (isEnrolled(q)) return 3;
            if (isCompletable(q)) return 4;
            return 5;
        };

        unclaimed.sort((a, b) => priority(a) - priority(b));
        return { unclaimedQuests: unclaimed, claimedQuests: claimed };
    }, [tick, runner.activeQuestId, runner.queueLength]);

    const filteredLogs = useMemo(() => {
        if (logFilter === "all") return recentLogs;
        if (logFilter === "warn_err") return recentLogs.filter(l => l.level === "warn" || l.level === "err");
        return recentLogs.filter(l => l.source === logFilter);
    }, [tick, logFilter, recentLogs.length]);

    const fetchState = loadFetchState();
    const maxFetches = getMaxDailyFetches(storeValues.maxDailyFetches);
    const fetchPct = Math.min(100, Math.round((fetchState.count / maxFetches) * 100));
    const minsUntilFetch = runner.nextFetchAt > Date.now() ? Math.ceil((runner.nextFetchAt - Date.now()) / 60_000) : null;
    const fetchSubtitle = fetchState.count >= maxFetches
        ? "Done for today • resets midnight"
        : minsUntilFetch != null
            ? `Next auto-check in ~${minsUntilFetch}m`
            : "Scheduled when online";

    const questCount = loadDailyQuestCount();
    const maxQuests = Math.max(0, Math.round(storeValues.maxDailyQuests ?? 3));
    const questCapReached = maxQuests > 0 && questCount >= maxQuests;
    const questPct = maxQuests > 0 ? Math.min(100, Math.round((questCount / maxQuests) * 100)) : null;
    const questSubtitle = maxQuests === 0
        ? "Unlimited daily quests"
        : questCapReached
            ? "Cap reached • resets midnight"
            : `${maxQuests - questCount} remaining today`;

    let globalLabel = "Offline";
    let globalColor = "var(--status-danger)";
    if (runner.isOnline) {
        if (runner.activeQuestId) {
            globalLabel = "Running Quest";
            globalColor = "var(--brand-500)";
        } else if (spoofState.status === "playing") {
            globalLabel = spoofState.isStreaming ? "Spoofing Game + Stream" : "Spoofing Game";
            globalColor = "var(--status-positive)";
        } else {
            globalLabel = "Online (Idle)";
            globalColor = "var(--status-positive)";
        }
    }

    const visibleQuests = questSubTab === "unclaimed" ? unclaimedQuests : claimedQuests;
    const setSetting = (key: string, value: any) => { settings.store[key] = value; };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", minWidth: "580px", minHeight: "480px" }}>
            {/* Compact Header */}
            <div style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
                padding: "8px 12px",
                borderRadius: "8px",
                background: "var(--background-secondary)"
            }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: "6px" }}>
                    <span style={{ fontSize: "13px", fontWeight: 700, color: "var(--text-normal)" }}>Idlecorder</span>
                    <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>v{PLUGIN_VERSION}</span>
                </div>
                <span style={{
                    fontSize: "12px",
                    fontWeight: 600,
                    color: globalColor,
                    padding: "2px 8px",
                    borderRadius: "999px",
                    background: "var(--background-tertiary)"
                }}>
                    {globalLabel}
                </span>
            </div>

            {/* Update Available Banner */}
            {update.hasUpdate && update.latestVersion && (
                <div style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "10px",
                    padding: "8px 12px",
                    borderRadius: "8px",
                    background: "var(--background-secondary-alt)",
                    border: "1px solid var(--brand-500)",
                    flexWrap: "wrap"
                }}>
                    <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-normal)" }}>
                        Update available: <span style={{ color: "var(--brand-500)" }}>v{update.latestVersion}</span> (current: v{PLUGIN_VERSION})
                    </span>
                    <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
                        <Button
                            size="xs"
                            variant="primary"
                            onClick={() => {
                                navigator.clipboard?.writeText(getOneLineUpdateCommand())
                                    .then(() => showToast({ text: "Idlecorder: Update command copied! Run it in your terminal.", variant: "success" }))
                                    .catch(() => showToast({ text: "Idlecorder: Failed to copy update command.", variant: "critical" }));
                            }}
                        >
                            Copy Update Command
                        </Button>
                        <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => window.open(update.releaseUrl, "_blank", "noopener,noreferrer")}
                        >
                            Open Release
                        </Button>
                    </div>
                </div>
            )}

            {/* Primary Navigation Tabs */}
            <div style={{ display: "flex", gap: "8px", borderBottom: "1px solid var(--background-modifier-accent)", paddingBottom: "8px" }}>
                <TabButton
                    active={mainTab === "quests"}
                    label={`Quests (${unclaimedQuests.length + claimedQuests.length})`}
                    onClick={() => setMainTab("quests")}
                />
                <TabButton
                    active={mainTab === "spoof"}
                    label="Activity Spoof"
                    onClick={() => setMainTab("spoof")}
                />
                <TabButton
                    active={mainTab === "settings"}
                    label="Settings"
                    onClick={() => setMainTab("settings")}
                />
                <TabButton
                    active={mainTab === "logs"}
                    label={`Logs (${recentLogs.length})`}
                    onClick={() => setMainTab("logs")}
                />
            </div>

            {/* Quests Tab */}
            {mainTab === "quests" && (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: "8px", alignItems: "stretch" }}>
                        <QuotaCard
                            label="Daily Fetches"
                            value={`${fetchState.count} / ${maxFetches}`}
                            subtitle={fetchSubtitle}
                            pct={fetchPct}
                            warn={fetchState.count >= maxFetches}
                        />
                        <QuotaCard
                            label="Daily Quests"
                            value={`${questCount} / ${maxQuests === 0 ? "∞" : maxQuests}`}
                            subtitle={questSubtitle}
                            pct={questPct}
                            warn={questCapReached}
                        />
                        <div style={{ display: "flex", alignItems: "center" }}>
                            <Button
                                size="small"
                                variant="secondary"
                                disabled={scanning}
                                onClick={async () => {
                                    setScanning(true);
                                    try {
                                        const summary = await scan(true);
                                        showToast({ text: `Idlecorder: ${summary}`, variant: runner.isOnline ? "success" : "critical" });
                                    } finally {
                                        setScanning(false);
                                        setTick(t => t + 1);
                                    }
                                }}
                            >
                                {scanning ? "Scanning..." : "Scan Now"}
                            </Button>
                        </div>
                    </div>

                    <div style={{ display: "flex", gap: "6px" }}>
                        <TabButton
                            active={questSubTab === "unclaimed"}
                            label={`Unclaimed Queue (${unclaimedQuests.length})`}
                            onClick={() => setQuestSubTab("unclaimed")}
                        />
                        <TabButton
                            active={questSubTab === "claimed"}
                            label={`Claimed (${claimedQuests.length})`}
                            onClick={() => setQuestSubTab("claimed")}
                        />
                    </div>

                    {visibleQuests.length === 0 ? (
                        <div style={{
                            padding: "16px",
                            borderRadius: "6px",
                            background: "var(--background-secondary-alt)",
                            fontSize: "13px",
                            color: "var(--text-muted)",
                            textAlign: "center"
                        }}>
                            {questSubTab === "unclaimed"
                                ? "No unclaimed quests in store. Open Discover → Quests once or click Scan Now."
                                : "No claimed quests in store yet."}
                        </div>
                    ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "400px", overflowY: "auto", paddingRight: "4px" }}>
                            {visibleQuests.map(q => (
                                <QuestCard
                                    key={q.id}
                                    quest={q}
                                    runner={runner}
                                    enrollingId={enrollingId}
                                    onEnroll={async quest => {
                                        setEnrollingId(quest.id);
                                        await directEnroll(quest);
                                        setEnrollingId(null);
                                        setTick(t => t + 1);
                                    }}
                                    onRemove={id => {
                                        removeFromQueue(id);
                                        setTick(t => t + 1);
                                    }}
                                    onRequeue={quest => {
                                        requeueQuest(quest);
                                        setTick(t => t + 1);
                                    }}
                                />
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Activity Spoof Tab */}
            {mainTab === "spoof" && (
                <ActivitySpoofTab onRefresh={() => setTick(t => t + 1)} />
            )}

            {/* Settings Tab */}
            {mainTab === "settings" && (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px", maxHeight: "500px", overflowY: "auto", paddingRight: "4px" }}>
                    <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-muted)" }}>Quest Automation</div>
                    <ToggleRow
                        label="Auto-Accept Quests"
                        description="Automatically enroll in available supported quests"
                        checked={Boolean(storeValues.autoAcceptQuests)}
                        onChange={v => setSetting("autoAcceptQuests", v)}
                    />
                    <NumberRow
                        label="Max Daily Fetches"
                        description="Maximum automatic quest list checks per day (1 to 3)"
                        value={storeValues.maxDailyFetches ?? 2}
                        min={1}
                        max={3}
                        onChange={v => setSetting("maxDailyFetches", v)}
                    />
                    <NumberRow
                        label="Max Daily Quests"
                        description="Maximum quests completed per day (0 = unlimited)"
                        value={storeValues.maxDailyQuests ?? 3}
                        min={0}
                        onChange={v => setSetting("maxDailyQuests", v)}
                    />

                    <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-muted)", marginTop: "4px" }}>Supported Task Types</div>
                    <ToggleRow
                        label="Watch Video Quests"
                        description="WATCH_VIDEO — 1x silent background playback"
                        checked={Boolean(storeValues.enableWatchVideo)}
                        onChange={v => setSetting("enableWatchVideo", v)}
                    />
                    <ToggleRow
                        label="Play on Desktop Quests"
                        description="PLAY_ON_DESKTOP — pauses if a real game is running"
                        checked={Boolean(storeValues.enablePlayOnDesktop)}
                        onChange={v => setSetting("enablePlayOnDesktop", v)}
                    />
                    <ToggleRow
                        label="Stream on Desktop Quests"
                        description="STREAM_ON_DESKTOP — requires active voice channel"
                        checked={Boolean(storeValues.enableStreamOnDesktop)}
                        onChange={v => setSetting("enableStreamOnDesktop", v)}
                    />
                    <ToggleRow
                        label="Play Activity Quests"
                        description="PLAY_ACTIVITY — requires active voice channel"
                        checked={Boolean(storeValues.enablePlayActivity)}
                        onChange={v => setSetting("enablePlayActivity", v)}
                    />

                    <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-muted)", marginTop: "4px" }}>Feedback & Maintenance</div>
                    <ToggleRow
                        label="Toast Notifications"
                        description="Show toasts for completions, VC reminders, and real-game pauses"
                        checked={Boolean(storeValues.showNotifications)}
                        onChange={v => setSetting("showNotifications", v)}
                    />
                    <ToggleRow
                        label="Console Progress Logging"
                        description="Mirror logs to the DevTools console"
                        checked={Boolean(storeValues.logProgress)}
                        onChange={v => setSetting("logProgress", v)}
                    />
                    <div style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "9px 12px",
                        borderRadius: "6px",
                        background: "var(--background-secondary-alt)"
                    }}>
                        <div>
                            <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>Version & Updates</div>
                            <div style={{ fontSize: "12px", color: update.hasUpdate ? "var(--brand-500)" : "var(--text-muted)" }}>
                                {update.checking
                                    ? "Checking for updates..."
                                    : update.hasUpdate && update.latestVersion
                                        ? `Update v${update.latestVersion} available (installed: v${PLUGIN_VERSION})`
                                        : update.error
                                            ? `Installed: v${PLUGIN_VERSION} • Check failed (${update.error})`
                                            : update.latestVersion
                                                ? `Installed: v${PLUGIN_VERSION} • Up to date`
                                                : `Installed: v${PLUGIN_VERSION}`}
                            </div>
                        </div>
                        <Button
                            size="xs"
                            variant="secondary"
                            disabled={checkingUpdate || update.checking}
                            onClick={async () => {
                                setCheckingUpdate(true);
                                try {
                                    const res = await checkForUpdates(true);
                                    if (res.hasUpdate && res.latestVersion) {
                                        showToast({ text: `Idlecorder: Update v${res.latestVersion} available!`, variant: "success" });
                                    } else if (res.error) {
                                        showToast({ text: `Idlecorder: Update check failed (${res.error}).`, variant: "critical" });
                                    } else {
                                        showToast({ text: `Idlecorder: You're up to date (v${PLUGIN_VERSION}).`, variant: "success" });
                                    }
                                } finally {
                                    setCheckingUpdate(false);
                                    setTick(t => t + 1);
                                }
                            }}
                        >
                            {checkingUpdate || update.checking ? "Checking..." : "Check Now"}
                        </Button>
                    </div>
                    <div style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "9px 12px",
                        borderRadius: "6px",
                        background: "var(--background-secondary-alt)"
                    }}>
                        <div>
                            <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>Reset Daily Counters</div>
                            <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>Clears today's fetch, quest, and spoofed minute counts</div>
                        </div>
                        <Button
                            size="xs"
                            variant="dangerSecondary"
                            onClick={() => {
                                resetDailyCounters();
                                showToast({ text: "Idlecorder: Daily counters reset.", variant: "success" });
                                setTick(t => t + 1);
                            }}
                        >
                            Reset
                        </Button>
                    </div>
                </div>
            )}

            {/* Logs Tab */}
            {mainTab === "logs" && (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <div style={{ display: "flex", gap: "6px" }}>
                            <TabButton active={logFilter === "all"} label="All" onClick={() => setLogFilter("all")} />
                            <TabButton active={logFilter === "Quest"} label="Quest" onClick={() => setLogFilter("Quest")} />
                            <TabButton active={logFilter === "Spoof"} label="Spoof" onClick={() => setLogFilter("Spoof")} />
                            <TabButton active={logFilter === "warn_err"} label="Warn / Err" onClick={() => setLogFilter("warn_err")} />
                        </div>
                        <div style={{ display: "flex", gap: "6px" }}>
                            <Button
                                size="xs"
                                variant="secondary"
                                onClick={() => {
                                    navigator.clipboard?.writeText(formatLogsText(filteredLogs))
                                        .then(() => showToast({ text: "Idlecorder: Logs copied!", variant: "success" }))
                                        .catch(() => showToast({ text: "Idlecorder: Failed to copy logs.", variant: "critical" }));
                                }}
                            >
                                Copy Logs
                            </Button>
                            <Button
                                size="xs"
                                variant="dangerSecondary"
                                onClick={() => {
                                    clearLogs();
                                    setTick(t => t + 1);
                                }}
                            >
                                Clear
                            </Button>
                        </div>
                    </div>
                    <div style={{
                        padding: "10px",
                        borderRadius: "6px",
                        background: "var(--background-tertiary)",
                        fontFamily: "var(--font-code)",
                        fontSize: "11px",
                        lineHeight: "1.55",
                        maxHeight: "440px",
                        overflowY: "auto",
                        userSelect: "text",
                        color: "var(--text-normal)"
                    }}>
                        {filteredLogs.length === 0 ? (
                            <div style={{ color: "var(--text-muted)" }}>No matching log entries.</div>
                        ) : filteredLogs.map((entry, i) => (
                            <div key={i} style={{ display: "flex", gap: "6px", alignItems: "baseline" }}>
                                <span style={{ color: "var(--text-muted)", flexShrink: 0 }}>[{entry.time}]</span>
                                <span style={{ fontWeight: 700, color: LEVEL_COLORS[entry.level], flexShrink: 0 }}>
                                    [{entry.source}]
                                </span>
                                <span style={{ color: entry.level === "err" ? "var(--status-danger)" : "var(--text-normal)", wordBreak: "break-word" }}>
                                    {entry.message}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

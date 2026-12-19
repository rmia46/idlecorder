/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Switch } from "@components/Switch";
import { React, showToast, TextInput, useEffect, useMemo, useState } from "@webpack/common";

import { ActivitySpoofTab } from "./ActivitySpoofTab";
import { directEnroll, getRunnerState, removeFromQueue, requeueQuest, scan } from "./runner";
import { getMaxDailyFetches, loadDailyQuestCount, loadFetchState } from "./storage";
import { getAnyTaskName, getQuestsStore, getTaskConfig, isCompletable, isCompleted, isEnrolled, recentLogs } from "./utils";

type MainTab = "quests" | "spoof" | "settings" | "activity";
type QuestSubTab = "unclaimed" | "claimed";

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
            padding: "10px 12px",
            borderRadius: "6px",
            background: "var(--background-secondary-alt)"
        }}>
            <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>{label}</div>
                <div style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "2px" }}>{description}</div>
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
            padding: "10px 12px",
            borderRadius: "6px",
            background: "var(--background-secondary-alt)"
        }}>
            <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>{label}</div>
                <div style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "2px" }}>{description}</div>
            </div>
            <div style={{ width: "84px", flexShrink: 0 }}>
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
                        <Button
                            size="xs"
                            variant="dangerSecondary"
                            onClick={() => onRemove(quest.id)}
                        >
                            Remove
                        </Button>
                    )}
                    {enrolled && !completed && isRemoved && completable && (
                        <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => onRequeue(quest)}
                        >
                            Re-queue
                        </Button>
                    )}
                </div>
            </div>
            {target > 0 && (
                <div style={{
                    marginTop: "8px",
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

export function QuestPanel({ settings }: QuestPanelProps) {
    const [mainTab, setMainTab] = useState<MainTab>("quests");
    const [questSubTab, setQuestSubTab] = useState<QuestSubTab>("unclaimed");
    const [tick, setTick] = useState(0);
    const [enrollingId, setEnrollingId] = useState<string | null>(null);

    const storeValues = settings.use();
    const runner = getRunnerState();

    // Only poll periodically when viewing live data or while a quest is actively running
    useEffect(() => {
        if (mainTab === "settings" && !runner.activeQuestId) return;
        const id = setInterval(() => setTick(t => t + 1), 1000);
        return () => clearInterval(id);
    }, [mainTab, runner.activeQuestId]);

    const { unclaimedQuests, claimedQuests } = useMemo(() => {
        const store = getQuestsStore();
        const allQuests: any[] = store?.quests ? [...store.quests.values()] : [];
        const now = Date.now();
        const activeQuests = allQuests.filter(q => new Date(q.config.expiresAt).getTime() > now);

        const unclaimed: any[] = [];
        const claimed: any[] = [];

        for (const q of activeQuests) {
            if (q.userStatus?.claimedAt) {
                claimed.push(q);
            } else {
                unclaimed.push(q);
            }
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

    const fetchState = loadFetchState();
    const questCount = loadDailyQuestCount();
    const maxQuests = Math.max(0, Math.round(storeValues.maxDailyQuests ?? 3));
    const minsUntilFetch = runner.nextFetchAt > Date.now() ? Math.ceil((runner.nextFetchAt - Date.now()) / 60_000) : null;

    const visibleQuests = questSubTab === "unclaimed" ? unclaimedQuests : claimedQuests;

    const setSetting = (key: string, value: any) => {
        settings.store[key] = value;
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", minWidth: "580px", minHeight: "480px" }}>
            {/* Compact Status Bar */}
            <div style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr 1fr auto",
                alignItems: "center",
                gap: "10px",
                padding: "10px 12px",
                borderRadius: "8px",
                background: "var(--background-secondary)"
            }}>
                <div>
                    <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>Status</div>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: runner.isOnline ? "var(--status-positive)" : "var(--status-danger)" }}>
                        {runner.isOnline ? (runner.activeQuestId ? "Running Quest" : "Online (Idle)") : "Offline"}
                    </div>
                </div>
                <div>
                    <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>Daily Fetches</div>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>
                        {fetchState.count} / {getMaxDailyFetches(storeValues.maxDailyFetches)} {minsUntilFetch != null ? `(~${minsUntilFetch}m)` : ""}
                    </div>
                </div>
                <div>
                    <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>Daily Quests</div>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>
                        {questCount} / {maxQuests === 0 ? "∞" : maxQuests}
                    </div>
                </div>
                <Button size="small" variant="secondary" onClick={() => { scan(true); setTick(t => t + 1); }}>
                    Scan Now
                </Button>
            </div>

            {/* Top-Level Navigation Tabs */}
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
                    active={mainTab === "activity"}
                    label={`Activity (${recentLogs.length})`}
                    onClick={() => setMainTab("activity")}
                />
            </div>

            {/* Quests Tab */}
            {mainTab === "quests" && (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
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
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "460px", overflowY: "auto", paddingRight: "4px" }}>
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
                <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "380px", overflowY: "auto", paddingRight: "4px" }}>
                    <ToggleRow
                        label="Auto-Accept Quests"
                        description="Automatically enroll in available supported quests"
                        checked={Boolean(storeValues.autoAcceptQuests)}
                        onChange={v => setSetting("autoAcceptQuests", v)}
                    />
                    <NumberRow
                        label="Max Daily Fetches"
                        description="Maximum quest list fetches per day (1 to 3)"
                        value={storeValues.maxDailyFetches ?? 2}
                        min={1}
                        max={3}
                        onChange={v => setSetting("maxDailyFetches", v)}
                    />
                    <NumberRow
                        label="Max Daily Quests"
                        description="Maximum quests to complete per day (0 = unlimited)"
                        value={storeValues.maxDailyQuests ?? 3}
                        min={0}
                        onChange={v => setSetting("maxDailyQuests", v)}
                    />
                    <ToggleRow
                        label="Watch Video Quests"
                        description="Allow WATCH_VIDEO quests (1x silent background playback)"
                        checked={Boolean(storeValues.enableWatchVideo)}
                        onChange={v => setSetting("enableWatchVideo", v)}
                    />
                    <ToggleRow
                        label="Play on Desktop Quests"
                        description="Allow PLAY_ON_DESKTOP quests (paused if a real game is running)"
                        checked={Boolean(storeValues.enablePlayOnDesktop)}
                        onChange={v => setSetting("enablePlayOnDesktop", v)}
                    />
                    <ToggleRow
                        label="Stream on Desktop Quests"
                        description="Allow STREAM_ON_DESKTOP quests (requires active voice channel)"
                        checked={Boolean(storeValues.enableStreamOnDesktop)}
                        onChange={v => setSetting("enableStreamOnDesktop", v)}
                    />
                    <ToggleRow
                        label="Play Activity Quests"
                        description="Allow PLAY_ACTIVITY quests (requires active voice channel)"
                        checked={Boolean(storeValues.enablePlayActivity)}
                        onChange={v => setSetting("enablePlayActivity", v)}
                    />
                    <ToggleRow
                        label="Toast Notifications"
                        description="Show toast notifications for completed quests and safety warnings"
                        checked={Boolean(storeValues.showNotifications)}
                        onChange={v => setSetting("showNotifications", v)}
                    />
                    <ToggleRow
                        label="Console Progress Logging"
                        description="Log quest completion progress to developer console"
                        checked={Boolean(storeValues.logProgress)}
                        onChange={v => setSetting("logProgress", v)}
                    />
                </div>
            )}

            {/* Activity Tab */}
            {mainTab === "activity" && (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                            Latest {recentLogs.length} events
                        </span>
                        <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => {
                                const text = recentLogs.join("\n") || "No activity logged yet.";
                                navigator.clipboard?.writeText(text)
                                    .then(() => showToast({ text: "QuestAutocompleter: Activity logs copied!", variant: "success" }))
                                    .catch(() => showToast({ text: "QuestAutocompleter: Failed to copy logs.", variant: "critical" }));
                            }}
                        >
                            Copy Logs
                        </Button>
                    </div>
                    <div style={{
                        padding: "10px",
                        borderRadius: "6px",
                        background: "var(--background-tertiary)",
                        fontFamily: "var(--font-code)",
                        fontSize: "11px",
                        lineHeight: "1.45",
                        maxHeight: "460px",
                        overflowY: "auto",
                        userSelect: "text",
                        color: "var(--text-normal)"
                    }}>
                        {recentLogs.length === 0 ? "No activity logged yet." : recentLogs.map((l, i) => (
                            <div key={i}>{l}</div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Modal, openModal, React, showToast, useEffect, useState } from "@webpack/common";

import { directEnroll, getRunnerState, removeFromQueue, requeueQuest, scan } from "./runner";
import { getMaxDailyFetches, loadDailyQuestCount, loadFetchState } from "./storage";
import { getAnyTaskName, getQuestsStore, getSettingsStore, getTaskConfig, isCompletable, isCompleted, isEnrolled, recentLogs } from "./utils";

function QuestMonitorModal({ onClose }: { onClose: () => void; }) {
    const [, setTick] = useState(0);
    const [enrollingId, setEnrollingId] = useState<string | null>(null);

    useEffect(() => {
        const id = setInterval(() => setTick(t => t + 1), 1000);
        return () => clearInterval(id);
    }, []);

    const store = getQuestsStore();
    const allQuests: any[] = store?.quests ? [...store.quests.values()] : [];
    const activeQuests = allQuests.filter(q => new Date(q.config.expiresAt).getTime() > Date.now());
    const runner = getRunnerState();
    const settings = getSettingsStore();
    const fetchState = loadFetchState();
    const questCount = loadDailyQuestCount();
    const maxQuests = Math.max(0, Math.round(settings.maxDailyQuests ?? 3));
    const minsUntilFetch = runner.nextFetchAt > Date.now() ? Math.ceil((runner.nextFetchAt - Date.now()) / 60_000) : null;

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "14px", padding: "8px 4px", minWidth: "560px" }}>
            <div style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 1fr)",
                gap: "10px",
                padding: "12px",
                borderRadius: "8px",
                background: "var(--background-secondary)"
            }}>
                <div>
                    <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>Status</div>
                    <div style={{ fontSize: "14px", fontWeight: 600, color: runner.isOnline ? "var(--status-positive)" : "var(--status-danger)" }}>
                        {runner.isOnline ? (runner.activeQuestId ? "Running Quest" : "Online (Idle)") : "Offline"}
                    </div>
                </div>
                <div>
                    <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>Daily Fetches</div>
                    <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-normal)" }}>
                        {fetchState.count} / {getMaxDailyFetches(settings.maxDailyFetches)} {minsUntilFetch != null ? `(~${minsUntilFetch}m)` : ""}
                    </div>
                </div>
                <div>
                    <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>Daily Quests</div>
                    <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-normal)" }}>
                        {questCount} / {maxQuests === 0 ? "∞" : maxQuests}
                    </div>
                </div>
            </div>

            <div>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-normal)", marginBottom: "8px" }}>
                    Quests in Store ({activeQuests.length})
                </div>
                {activeQuests.length === 0 ? (
                    <div style={{ fontSize: "14px", color: "var(--text-muted)" }}>
                        No quests loaded yet. Open Discover → Quests once or click Scan Now.
                    </div>
                ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "320px", overflowY: "auto", paddingRight: "4px" }}>
                        {activeQuests.map(q => {
                            const name = q.config.messages?.questName ?? q.id;
                            const task = getAnyTaskName(q);
                            const target = getTaskConfig(q)?.tasks?.[task]?.target ?? 0;
                            const isActive = q.id === runner.activeQuestId;
                            const isQueued = runner.questQueueIds.includes(q.id);
                            const isRemoved = runner.manuallyRemovedIds.has(q.id);
                            const completable = isCompletable(q);
                            const enrolled = isEnrolled(q);
                            const completed = isCompleted(q);

                            const done = completed
                                ? target
                                : isActive && runner.activeQuestProgress
                                    ? runner.activeQuestProgress.done
                                    : Math.floor(q.userStatus?.progress?.[task]?.value ?? 0);
                            const pct = target > 0 ? Math.min(100, Math.round((done / target) * 100)) : 0;

                            let badge = "Not Enrolled";
                            let badgeColor = "var(--text-muted)";
                            if (completed) {
                                badge = q.userStatus?.claimedAt ? "Claimed" : "Ready to Claim";
                                badgeColor = "var(--status-positive)";
                            } else if (isActive) {
                                badge = "Active";
                                badgeColor = "var(--brand-500)";
                            } else if (isQueued) {
                                badge = "Queued";
                                badgeColor = "var(--status-warning)";
                            } else if (isRemoved) {
                                badge = "Removed from Queue";
                                badgeColor = "var(--text-muted)";
                            } else if (enrolled) {
                                badge = completable ? "Enrolled" : "Disabled/Unsupported";
                            } else if (!completable) {
                                badge = "Unsupported";
                            }

                            return (
                                <div key={q.id} style={{
                                    padding: "10px 12px",
                                    borderRadius: "6px",
                                    background: "var(--background-secondary-alt)"
                                }}>
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px" }}>
                                        <div style={{ minWidth: 0, flex: 1 }}>
                                            <div style={{ fontSize: "14px", fontWeight: 500, color: "var(--text-normal)" }}>{name}</div>
                                            <div style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "2px" }}>
                                                {task} • {done}/{target}s ({pct}%) • <span style={{ fontWeight: 600, color: badgeColor }}>{badge}</span>
                                            </div>
                                        </div>
                                        <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
                                            {!enrolled && !completed && completable && (
                                                <Button
                                                    size="xs"
                                                    variant="primary"
                                                    disabled={enrollingId === q.id}
                                                    onClick={async () => {
                                                        setEnrollingId(q.id);
                                                        await directEnroll(q);
                                                        setEnrollingId(null);
                                                        setTick(t => t + 1);
                                                    }}
                                                >
                                                    {enrollingId === q.id ? "Enrolling..." : "Enroll"}
                                                </Button>
                                            )}
                                            {(isActive || isQueued) && (
                                                <Button
                                                    size="xs"
                                                    variant="dangerSecondary"
                                                    onClick={() => {
                                                        removeFromQueue(q.id);
                                                        setTick(t => t + 1);
                                                    }}
                                                >
                                                    Remove
                                                </Button>
                                            )}
                                            {enrolled && !completed && isRemoved && completable && (
                                                <Button
                                                    size="xs"
                                                    variant="secondary"
                                                    onClick={() => {
                                                        requeueQuest(q);
                                                        setTick(t => t + 1);
                                                    }}
                                                >
                                                    Re-queue
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                    {target > 0 && (
                                        <div style={{
                                            marginTop: "8px",
                                            height: "5px",
                                            borderRadius: "3px",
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
                        })}
                    </div>
                )}
            </div>

            <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                    <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-normal)" }}>
                        Recent Activity
                    </div>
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
                    maxHeight: "180px",
                    overflowY: "auto",
                    userSelect: "text",
                    color: "var(--text-normal)"
                }}>
                    {recentLogs.length === 0 ? "No activity logged yet." : recentLogs.map((l, i) => (
                        <div key={i}>{l}</div>
                    ))}
                </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "4px" }}>
                <Button size="small" variant="secondary" onClick={() => { scan(true); setTick(t => t + 1); }}>
                    Scan Now
                </Button>
                <Button size="small" onClick={onClose}>
                    Close
                </Button>
            </div>
        </div>
    );
}

export function openQuestMonitorModal() {
    openModal((props: any) => (
        <Modal {...props} size="lg" title="QuestAutocompleter Monitor">
            <QuestMonitorModal onClose={props.onClose} />
        </Modal>
    ));
}

export function QuestMonitorSetting() {
    const [, setTick] = useState(0);

    useEffect(() => {
        const id = setInterval(() => setTick(t => t + 1), 1500);
        return () => clearInterval(id);
    }, []);

    const runner = getRunnerState();
    const activeName = runner.activeQuestId
        ? (getQuestsStore()?.quests?.get(runner.activeQuestId)?.config?.messages?.questName ?? runner.activeQuestId)
        : null;

    return (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "14px", color: "var(--text-muted)" }}>
                {activeName
                    ? `Active: ${activeName} (${runner.activeQuestProgress ? `${runner.activeQuestProgress.done}/${runner.activeQuestProgress.total}s` : "running"})`
                    : `Queued: ${runner.queueLength} • Daily quests: ${loadDailyQuestCount()}`}
            </span>
            <div style={{ display: "flex", gap: "8px" }}>
                <Button size="small" variant="secondary" onClick={() => { scan(true); setTick(t => t + 1); }}>
                    Scan Now
                </Button>
                <Button size="small" onClick={openQuestMonitorModal}>
                    Open Quest Window
                </Button>
            </div>
        </div>
    );
}

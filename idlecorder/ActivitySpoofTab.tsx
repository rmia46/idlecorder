/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { React, TextInput, useState } from "@webpack/common";

import {
    addFavoriteGame,
    getActivitySpoofState,
    getFavoriteGamesList,
    isInVoiceChannel,
    reloadActivitySpoof,
    removeFavoriteGame,
    searchDetectableGames,
    setActivityMode,
    startActivitySessionNow,
    startActivityStreamNow,
    stopActivitySessionEarly,
    stopActivityStreamNow
} from "./activitySpoofer";
import { loadActivityConfig, saveActivityConfig } from "./storage";
import type { ActivitySpoofConfig, ActivitySpoofMode, FavoriteGame } from "./types";

function clampInt(raw: string, min: number, max: number, fallback: number): number {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
}

function formatStatus(state: ReturnType<typeof getActivitySpoofState>): { text: string; color: string; } {
    const minsLeft = state.sessionEndsAt ? Math.max(1, Math.ceil((state.sessionEndsAt - Date.now()) / 60_000)) : null;
    const minsNext = state.nextStartAt ? Math.max(1, Math.ceil((state.nextStartAt - Date.now()) / 60_000)) : null;

    switch (state.status) {
        case "playing":
            return {
                text: `Playing ${state.currentGame?.name ?? "game"}${state.isStreaming ? " • Streaming in VC" : ""} (~${minsLeft ?? 1}m left)`,
                color: "var(--status-positive)"
            };
        case "idle_custom":
            return { text: "Custom mode ready — pick a game below", color: "var(--brand-500)" };
        case "idle_delay":
            return { text: `Auto-start scheduled in ~${minsNext ?? 1}m`, color: "var(--brand-500)" };
        case "cooldown":
            return { text: `On break • next session in ~${minsNext ?? 1}m`, color: "var(--status-warning)" };
        case "waiting_peak":
            return { text: "Waiting for peak hours window", color: "var(--text-muted)" };
        case "paused_real_game":
            return { text: "Paused — real game detected", color: "var(--status-warning)" };
        case "paused_quest":
            return { text: "Paused — active quest has priority", color: "var(--brand-500)" };
        case "daily_cap":
            return { text: "Daily minute cap reached (resets midnight)", color: "var(--text-muted)" };
        case "no_favorites":
            return { text: "Search and add at least one favorite game above", color: "var(--status-warning)" };
        default:
            return { text: "Activity Spoofer is Off", color: "var(--text-muted)" };
    }
}

function ModePill({
    active,
    label,
    onClick
}: {
    active: boolean;
    label: string;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            style={{
                flex: 1,
                padding: "7px 10px",
                borderRadius: "6px",
                border: "none",
                cursor: "pointer",
                fontSize: "12px",
                fontWeight: 600,
                background: active ? "var(--brand-500)" : "transparent",
                color: active ? "var(--white-500, #fff)" : "var(--text-muted)",
                transition: "background 0.15s ease, color 0.15s ease"
            }}
        >
            {label}
        </button>
    );
}

export function ActivitySpoofTab({ onRefresh }: { onRefresh: () => void; }) {
    const [config, setConfig] = useState<ActivitySpoofConfig>(() => loadActivityConfig());
    const [favorites, setFavorites] = useState<FavoriteGame[]>(() => getFavoriteGamesList());
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<FavoriteGame[]>([]);
    const [searching, setSearching] = useState(false);
    const [hasSearched, setHasSearched] = useState(false);

    const state = getActivitySpoofState();
    const statusInfo = formatStatus(state);
    const inVc = isInVoiceChannel();
    const dailyPct = state.dailyMaxMinutes > 0 ? Math.min(100, Math.round((state.dailyMinutesUsed / state.dailyMaxMinutes) * 100)) : 0;

    const isAuto = config.mode === "automated";
    const isCustom = config.mode === "custom";
    const blockedByConflict = state.status === "paused_real_game" || state.status === "paused_quest";

    const updateConfig = (patch: Partial<ActivitySpoofConfig>) => {
        const next = { ...config, ...patch, enabled: (patch.mode ?? config.mode) === "automated" };
        setConfig(next);
        saveActivityConfig(next);
        reloadActivitySpoof();
        onRefresh();
    };

    const handleModeChange = (mode: ActivitySpoofMode) => {
        if (mode === config.mode) return;
        setActivityMode(mode);
        setConfig(loadActivityConfig());
        onRefresh();
    };

    const addFavorite = (game: FavoriteGame) => {
        setFavorites(addFavoriteGame(game));
        onRefresh();
    };

    const removeFavorite = (id: string) => {
        setFavorites(removeFavoriteGame(id));
        onRefresh();
    };

    const runSearch = async () => {
        if (!query.trim()) {
            setResults([]);
            setHasSearched(false);
            return;
        }
        setSearching(true);
        const found = await searchDetectableGames(query);
        setResults(found);
        setHasSearched(true);
        setSearching(false);
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", maxHeight: "520px", overflowY: "auto", paddingRight: "6px" }}>
            {/* Live Status Banner */}
            <div style={{
                display: "flex",
                flexDirection: "column",
                gap: "8px",
                padding: "12px",
                borderRadius: "8px",
                background: "var(--background-secondary)"
            }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: "13px", fontWeight: 600, color: statusInfo.color }}>{statusInfo.text}</div>
                        <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "2px", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                            <span>Today: {state.dailyMinutesUsed} / {state.dailyMaxMinutes} min ({dailyPct}%)</span>
                            <span>•</span>
                            <span style={{ fontWeight: 600, color: inVc ? "var(--status-positive)" : "var(--status-warning)" }}>
                                {inVc ? "In Voice Channel" : "Not in VC (join VC to stream)"}
                            </span>
                        </div>
                    </div>
                    {state.status === "playing" && (
                        <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
                            {state.isStreaming ? (
                                <Button size="xs" variant="secondary" onClick={() => { stopActivityStreamNow(); onRefresh(); }}>
                                    Stop Stream
                                </Button>
                            ) : (
                                <Button
                                    size="xs"
                                    variant="primary"
                                    disabled={!inVc}
                                    onClick={() => { startActivityStreamNow(); onRefresh(); }}
                                >
                                    Start Stream
                                </Button>
                            )}
                            <Button size="xs" variant="dangerSecondary" onClick={() => { stopActivitySessionEarly(); onRefresh(); }}>
                                {isAuto ? "Stop & Break" : "Stop"}
                            </Button>
                        </div>
                    )}
                </div>
                <div style={{ height: "4px", borderRadius: "2px", background: "var(--background-modifier-accent)", overflow: "hidden" }}>
                    <div style={{ width: `${dailyPct}%`, height: "100%", background: "var(--brand-500)", transition: "width 0.3s ease" }} />
                </div>
            </div>

            {/* 1. Search & Add Favorite Games (First) */}
            <div style={{
                display: "flex",
                flexDirection: "column",
                gap: "8px",
                padding: "10px 12px",
                borderRadius: "8px",
                background: "var(--background-secondary-alt)"
            }}>
                <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>
                    Search & Add Games
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                    <div style={{ flex: 1 }}>
                        <TextInput
                            placeholder="Search game name (e.g. cs2, gtav) or paste App ID..."
                            value={query}
                            onChange={(v: string) => setQuery(v)}
                            onKeyDown={(e: any) => {
                                if (e.key === "Enter") runSearch();
                            }}
                        />
                    </div>
                    <Button size="small" variant="secondary" disabled={searching} onClick={runSearch}>
                        {searching ? "Searching..." : "Search"}
                    </Button>
                </div>

                {hasSearched && !searching && results.length === 0 && (
                    <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                        No matching games found. Try another name or paste the Discord App ID.
                    </div>
                )}

                {results.length > 0 && (
                    <div style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "5px",
                        maxHeight: "220px",
                        overflowY: "auto",
                        padding: "6px",
                        borderRadius: "6px",
                        border: "1px solid var(--background-modifier-accent)",
                        background: "var(--background-tertiary)"
                    }}>
                        {results.map(g => {
                            const added = favorites.some(f => f.id === g.id);
                            return (
                                <div key={g.id} style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    gap: "10px",
                                    padding: "5px 8px",
                                    borderRadius: "4px",
                                    background: "var(--background-secondary-alt)"
                                }}>
                                    <span style={{ fontSize: "13px", color: "var(--text-normal)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                        {g.name}
                                    </span>
                                    <Button
                                        size="xs"
                                        variant={added ? "secondary" : "primary"}
                                        disabled={added}
                                        onClick={() => addFavorite(g)}
                                    >
                                        {added ? "Added" : "+ Add"}
                                    </Button>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* 2. Explicit Mode Switch (Mutually Exclusive) */}
            <div style={{
                display: "flex",
                flexDirection: "column",
                gap: "6px",
                padding: "10px 12px",
                borderRadius: "8px",
                background: "var(--background-secondary-alt)"
            }}>
                <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>Mode</div>
                <div style={{ display: "flex", gap: "4px", padding: "3px", borderRadius: "8px", background: "var(--background-tertiary)" }}>
                    <ModePill active={config.mode === "off"} label="Off" onClick={() => handleModeChange("off")} />
                    <ModePill active={isAuto} label="Automated" onClick={() => handleModeChange("automated")} />
                    <ModePill active={isCustom} label="Custom (Manual)" onClick={() => handleModeChange("custom")} />
                </div>
                <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                    {config.mode === "off" && "Spoofing is stopped. Choose Automated for scheduled rotation or Custom to pick a game yourself."}
                    {isAuto && "Automated scheduler rotates favorites during peak hours with realistic breaks. Manual Play/Stream is locked."}
                    {isCustom && "Manual control only — Automated scheduler is disabled and will not override your choice."}
                </div>
            </div>

            {/* 3. Favorite Games List */}
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>
                        Favorite Games ({favorites.length})
                    </div>
                    {isCustom && !inVc && (
                        <span style={{ fontSize: "11px", color: "var(--status-warning)", fontWeight: 500 }}>
                            Join a voice channel to enable Stream
                        </span>
                    )}
                </div>

                {favorites.length === 0 ? (
                    <div style={{ fontSize: "12px", color: "var(--text-muted)", padding: "10px 12px", borderRadius: "6px", background: "var(--background-secondary-alt)" }}>
                        No favorites added yet. Use the search box above to add games.
                    </div>
                ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                        {favorites.map(g => {
                            const isCurrent = state.status === "playing" && state.currentGame?.id === g.id;
                            const isCurrentStream = isCurrent && state.isStreaming;
                            return (
                                <div key={g.id} style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    gap: "8px",
                                    padding: "6px 10px",
                                    borderRadius: "6px",
                                    background: "var(--background-secondary-alt)"
                                }}>
                                    <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-normal)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                                        {g.name}
                                    </span>
                                    <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
                                        {isCustom && (
                                            <>
                                                <Button
                                                    size="xs"
                                                    variant={isCurrent ? "secondary" : "primary"}
                                                    disabled={isCurrent || blockedByConflict}
                                                    onClick={() => { startActivitySessionNow(g.id); onRefresh(); }}
                                                >
                                                    {isCurrent ? "Playing" : "Play"}
                                                </Button>
                                                <Button
                                                    size="xs"
                                                    variant="secondary"
                                                    disabled={isCurrentStream || blockedByConflict || !inVc}
                                                    onClick={() => { startActivityStreamNow(g.id); onRefresh(); }}
                                                >
                                                    {isCurrentStream ? "Streaming" : "Stream"}
                                                </Button>
                                            </>
                                        )}
                                        <Button size="xs" variant="dangerSecondary" onClick={() => removeFavorite(g.id)}>
                                            Remove
                                        </Button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* 4. Automated Schedule Controls (only active in Automated mode) */}
            <div style={{
                display: "flex",
                flexDirection: "column",
                gap: "8px",
                opacity: isAuto ? 1 : 0.5,
                pointerEvents: isAuto ? "auto" : "none"
            }}>
                <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-muted)" }}>
                    Automated Schedule {isAuto ? "" : "(switch to Automated mode to edit)"}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                    <div style={{ padding: "8px 10px", borderRadius: "6px", background: "var(--background-secondary-alt)" }}>
                        <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-normal)", marginBottom: "4px" }}>
                            Peak Hours (0–23)
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            <TextInput
                                type="number"
                                value={String(config.peakStartHour)}
                                onChange={(v: string) => updateConfig({ peakStartHour: clampInt(v, 0, 23, config.peakStartHour) })}
                            />
                            <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>to</span>
                            <TextInput
                                type="number"
                                value={String(config.peakEndHour)}
                                onChange={(v: string) => updateConfig({ peakEndHour: clampInt(v, 0, 23, config.peakEndHour) })}
                            />
                        </div>
                    </div>

                    <div style={{ padding: "8px 10px", borderRadius: "6px", background: "var(--background-secondary-alt)" }}>
                        <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-normal)", marginBottom: "4px" }}>
                            Session Length (min, max 240)
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            <TextInput
                                type="number"
                                value={String(config.minSessionMinutes)}
                                onChange={(v: string) => updateConfig({ minSessionMinutes: clampInt(v, 15, 240, config.minSessionMinutes) })}
                            />
                            <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>–</span>
                            <TextInput
                                type="number"
                                value={String(config.maxSessionMinutes)}
                                onChange={(v: string) => updateConfig({ maxSessionMinutes: clampInt(v, 15, 240, config.maxSessionMinutes) })}
                            />
                        </div>
                    </div>

                    <div style={{ padding: "8px 10px", borderRadius: "6px", background: "var(--background-secondary-alt)" }}>
                        <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-normal)", marginBottom: "4px" }}>
                            Daily Cap (minutes)
                        </div>
                        <TextInput
                            type="number"
                            value={String(config.dailyMaxMinutes)}
                            onChange={(v: string) => updateConfig({ dailyMaxMinutes: clampInt(v, 30, 720, config.dailyMaxMinutes) })}
                        />
                    </div>

                    <div style={{ padding: "8px 10px", borderRadius: "6px", background: "var(--background-secondary-alt)" }}>
                        <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-normal)", marginBottom: "4px" }}>
                            VC Stream Chance (%)
                        </div>
                        <TextInput
                            type="number"
                            value={String(config.streamChancePct)}
                            onChange={(v: string) => updateConfig({ streamChancePct: clampInt(v, 0, 100, config.streamChancePct) })}
                        />
                    </div>

                    <div style={{ padding: "8px 10px", borderRadius: "6px", background: "var(--background-secondary-alt)", gridColumn: "1 / -1" }}>
                        <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-normal)", marginBottom: "4px" }}>
                            Start Delay (max min, 0 = instant)
                        </div>
                        <TextInput
                            type="number"
                            value={String(config.maxStartDelayMinutes ?? 3)}
                            onChange={(v: string) => updateConfig({ maxStartDelayMinutes: clampInt(v, 0, 30, config.maxStartDelayMinutes ?? 3) })}
                        />
                    </div>
                </div>
            </div>
        </div>
    );
}

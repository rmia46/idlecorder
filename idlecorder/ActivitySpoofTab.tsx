/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Switch } from "@components/Switch";
import { React, TextInput, useState } from "@webpack/common";

import {
    addFavoriteGame,
    getActivitySpoofState,
    getFavoriteGamesList,
    reloadActivitySpoof,
    removeFavoriteGame,
    searchDetectableGames,
    startActivitySessionNow,
    startActivityStreamNow,
    stopActivitySessionEarly,
    stopActivityStreamNow
} from "./activitySpoofer";
import {
    loadActivityConfig,
    saveActivityConfig
} from "./storage";
import type { ActivitySpoofConfig, FavoriteGame } from "./types";

function formatStatus(state: ReturnType<typeof getActivitySpoofState>): { text: string; color: string; } {
    const minsLeft = state.sessionEndsAt ? Math.max(1, Math.ceil((state.sessionEndsAt - Date.now()) / 60_000)) : null;
    const minsNext = state.nextStartAt ? Math.max(1, Math.ceil((state.nextStartAt - Date.now()) / 60_000)) : null;

    switch (state.status) {
        case "playing":
            return {
                text: `Playing ${state.currentGame?.name ?? "game"}${state.isStreaming ? " (Streaming in VC)" : ""} • ~${minsLeft ?? 1}m left`,
                color: "var(--status-positive)"
            };
        case "idle_delay":
            return { text: `Starting session in ~${minsNext ?? 1}m`, color: "var(--brand-500)" };
        case "cooldown":
            return { text: `On break • next check in ~${minsNext ?? 1}m`, color: "var(--status-warning)" };
        case "waiting_peak":
            return { text: "Waiting for peak hours", color: "var(--text-muted)" };
        case "paused_real_game":
            return { text: "Paused (real game running)", color: "var(--status-warning)" };
        case "paused_quest":
            return { text: "Paused (active quest running)", color: "var(--brand-500)" };
        case "daily_cap":
            return { text: "Daily hour cap reached", color: "var(--text-muted)" };
        case "no_favorites":
            return { text: "Add at least one favorite game below", color: "var(--status-warning)" };
        default:
            return { text: "Disabled", color: "var(--text-muted)" };
    }
}

function clampInt(raw: string, min: number, max: number, fallback: number): number {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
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

    const updateConfig = (patch: Partial<ActivitySpoofConfig>) => {
        const next = { ...config, ...patch };
        setConfig(next);
        saveActivityConfig(next);
        reloadActivitySpoof();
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
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", maxHeight: "540px", overflowY: "auto", paddingRight: "6px" }}>
            {/* Live Status & Manual Controls */}
            <div style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "10px",
                padding: "10px 12px",
                borderRadius: "6px",
                background: "var(--background-secondary)"
            }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: statusInfo.color }}>{statusInfo.text}</div>
                    <div style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "2px" }}>
                        Today: {state.dailyMinutesUsed} / {state.dailyMaxMinutes} min
                    </div>
                </div>
                <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
                    {state.status === "playing" ? (
                        <>
                            {state.isStreaming ? (
                                <Button size="xs" variant="secondary" onClick={() => { stopActivityStreamNow(); onRefresh(); }}>
                                    Stop Stream
                                </Button>
                            ) : (
                                <Button size="xs" variant="primary" onClick={() => { startActivityStreamNow(); onRefresh(); }}>
                                    Start Stream
                                </Button>
                            )}
                            <Button size="xs" variant="dangerSecondary" onClick={() => { stopActivitySessionEarly(); onRefresh(); }}>
                                Stop & Break
                            </Button>
                        </>
                    ) : (
                        <Button
                            size="xs"
                            variant="primary"
                            disabled={favorites.length === 0 || state.status === "paused_real_game" || state.status === "paused_quest"}
                            onClick={() => { startActivitySessionNow(); onRefresh(); }}
                        >
                            Start Now
                        </Button>
                    )}
                </div>
            </div>

            {/* Enable & Schedule Settings */}
            <div style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "10px 12px",
                borderRadius: "6px",
                background: "var(--background-secondary-alt)"
            }}>
                <div>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>Enable Activity Spoofer</div>
                    <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                        Rotates favorite games during peak hours with realistic breaks (yields to quests & real games)
                    </div>
                </div>
                <Switch checked={config.enabled} onChange={val => updateConfig({ enabled: val })} />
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
            </div>

            {/* Game Search */}
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>
                    Search & Add Favorite Games
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                    <div style={{ flex: 1 }}>
                        <TextInput
                            placeholder="Search game name or paste App ID..."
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
                        gap: "6px",
                        maxHeight: "260px",
                        overflowY: "auto",
                        padding: "8px",
                        borderRadius: "6px",
                        border: "1px solid var(--background-modifier-accent)",
                        background: "var(--background-tertiary)"
                    }}>
                        {results.map(g => {
                            const added = favorites.some(f => f.id === g.id);
                            return (
                                <div key={g.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", padding: "6px 8px", borderRadius: "4px", background: "var(--background-secondary-alt)" }}>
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

            {/* Favorites List */}
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-normal)" }}>
                    Favorite Games ({favorites.length})
                </div>
                {favorites.length === 0 ? (
                    <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                        No favorites added yet. Search above to add games you want to rotate.
                    </div>
                ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                        {favorites.map(g => {
                            const isCurrent = state.status === "playing" && state.currentGame?.id === g.id;
                            const isCurrentStream = isCurrent && state.isStreaming;
                            const blocked = state.status === "paused_real_game" || state.status === "paused_quest";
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
                                        <Button
                                            size="xs"
                                            variant={isCurrent ? "secondary" : "primary"}
                                            disabled={isCurrent || blocked}
                                            onClick={() => { startActivitySessionNow(g.id); onRefresh(); }}
                                        >
                                            {isCurrent ? "Playing" : "Play"}
                                        </Button>
                                        <Button
                                            size="xs"
                                            variant="secondary"
                                            disabled={isCurrentStream || blocked}
                                            onClick={() => { startActivityStreamNow(g.id); onRefresh(); }}
                                        >
                                            {isCurrentStream ? "Streaming" : "Stream"}
                                        </Button>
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
        </div>
    );
}

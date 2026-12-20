/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { PLUGIN_VERSION, REPO_SLUG } from "./types";
import { detectHostOS, log, notify } from "./utils";

export interface UpdateState {
    currentVersion: string;
    latestVersion: string | null;
    releaseUrl: string;
    hasUpdate: boolean;
    checking: boolean;
    checkedOnce: boolean;
    error: string | null;
}

const state: UpdateState = {
    currentVersion: PLUGIN_VERSION,
    latestVersion: null,
    releaseUrl: `https://github.com/${REPO_SLUG}/releases/latest`,
    hasUpdate: false,
    checking: false,
    checkedOnce: false,
    error: null
};

function parseSemver(ver: string): [number, number, number] {
    const clean = ver.trim().replace(/^v/i, "").split("-")[0];
    const parts = clean.split(".").map(n => Number.parseInt(n, 10));
    return [
        Number.isFinite(parts[0]) ? parts[0] : 0,
        Number.isFinite(parts[1]) ? parts[1] : 0,
        Number.isFinite(parts[2]) ? parts[2] : 0
    ];
}

function isNewerVersion(latest: string, current: string): boolean {
    const a = parseSemver(latest);
    const b = parseSemver(current);
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) return a[i] > b[i];
    }
    return false;
}

export function getUpdateState(): UpdateState {
    return { ...state };
}

export function getOneLineUpdateCommand(): string {
    if (detectHostOS() === "win32") {
        return `irm https://raw.githubusercontent.com/${REPO_SLUG}/main/installers/install.ps1 | iex`;
    }
    return `curl -fsSL https://raw.githubusercontent.com/${REPO_SLUG}/main/installers/install.sh | bash`;
}

export async function checkForUpdates(force = false): Promise<UpdateState> {
    if (state.checking) return getUpdateState();
    if (!force && state.checkedOnce) return getUpdateState();

    state.checking = true;
    state.error = null;

    try {
        const res = await fetch(`https://api.github.com/repos/${REPO_SLUG}/releases/latest`, {
            headers: { Accept: "application/vnd.github+json" }
        });

        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }

        const data = await res.json();
        const tag = String(data?.tag_name ?? "").replace(/^v/i, "").trim();
        if (!tag) {
            throw new Error("No release tag found");
        }

        state.latestVersion = tag;
        state.releaseUrl = typeof data?.html_url === "string" ? data.html_url : state.releaseUrl;
        state.hasUpdate = isNewerVersion(tag, PLUGIN_VERSION);
        state.checkedOnce = true;

        if (state.hasUpdate) {
            log(`Update available: v${tag} (current: v${PLUGIN_VERSION}).`);
            notify(`Update v${tag} is available! Open Idlecorder Settings to update.`, undefined, `update:${tag}`);
        } else if (force) {
            log(`Idlecorder is up to date (v${PLUGIN_VERSION}).`);
        }
    } catch (e: any) {
        state.checkedOnce = true;
        state.error = e?.message ?? "Update check failed";
        if (force) {
            log(`Update check failed: ${state.error}`);
        }
    } finally {
        state.checking = false;
    }

    return getUpdateState();
}

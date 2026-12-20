<#
.SYNOPSIS
    Idlecorder (QuestAutocompleter + Vencord) Installer for Windows.
.DESCRIPTION
    Uses official VencordInstallerCli.exe with VENCORD_DEV_INSTALL=1 so the custom
    dist/ folder is loaded directly and not overwritten by Vencord auto-updates.
#>

param(
    [switch]$Install,
    [switch]$Vesktop,
    [switch]$Uninstall,
    [switch]$Build
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir
$IdleDir = if ($env:IDLE_DIR) { $env:IDLE_DIR } else { Join-Path $env:LOCALAPPDATA "Idlecorder" }
$DistTarget = Join-Path $IdleDir "dist"
$InstallerDir = Join-Path $IdleDir "installer"
$InstallerBin = Join-Path $InstallerDir "VencordInstallerCli.exe"
$InstallerUrl = "https://github.com/Vencord/Installer/releases/latest/download/VencordInstallerCli.exe"
$VencordSrc = if ($env:VENCORD_SRC) { $env:VENCORD_SRC } else { Join-Path $IdleDir "vencord-src" }

function Write-Info($msg) { Write-Host "[Idlecorder] $msg" -ForegroundColor Cyan }
function Write-Ok($msg)   { Write-Host "[OK] $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "[WARN] $msg" -ForegroundColor Yellow }
function Write-Err($msg)  { Write-Host "[ERROR] $msg" -ForegroundColor Red }

function Find-LocalDist {
    $candidates = @(
        (Join-Path $ScriptDir "dist"),
        (Join-Path $RootDir "dist")
    )
    foreach ($dir in $candidates) {
        if ((Test-Path $dir) -and (Test-Path (Join-Path $dir "renderer.js"))) {
            return $dir
        }
    }
    return $null
}

function Find-PluginSrc {
    $candidates = @(
        (Join-Path $ScriptDir "questAutocompleter"),
        (Join-Path $RootDir "questAutocompleter")
    )
    foreach ($dir in $candidates) {
        if (Test-Path $dir) {
            return $dir
        }
    }
    return $null
}

function Copy-DistFolder($src) {
    if (Test-Path $DistTarget) {
        Remove-Item -Path (Join-Path $DistTarget "*") -Recurse -Force -ErrorAction SilentlyContinue
    } else {
        New-Item -ItemType Directory -Path $DistTarget -Force | Out-Null
    }
    Copy-Item -Path (Join-Path $src "*") -Destination $DistTarget -Recurse -Force
    Write-Ok "Installed dist\ to $DistTarget"
}

function Build-FromSource {
    $pluginSrc = Find-PluginSrc
    if (-not $pluginSrc) {
        throw "Could not find questAutocompleter\ source folder to build."
    }

    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        throw "git is required to build from source. Install Git for Windows or use the prebuilt release zip."
    }
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        throw "node is required to build from source. Install Node.js or use the prebuilt release zip."
    }

    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        if (Get-Command corepack -ErrorAction SilentlyContinue) {
            Write-Info "pnpm not found; enabling via corepack..."
            corepack enable | Out-Null
        }
    }
    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        throw "pnpm is required to build from source. Run: npm install -g pnpm"
    }

    if (-not (Test-Path (Join-Path $VencordSrc ".git"))) {
        Write-Info "Cloning Vencord into $VencordSrc..."
        git clone --depth 1 https://github.com/Vendicated/Vencord.git $VencordSrc
    } else {
        Write-Info "Updating Vencord repo at $VencordSrc..."
        git -C $VencordSrc pull --ff-only
        if ($LASTEXITCODE -ne 0) {
            Write-Warn "Could not fast-forward Vencord; building current checkout."
        }
    }

    $pluginDest = Join-Path $VencordSrc "src\plugins\questAutocompleter"
    if (Test-Path $pluginDest) {
        Remove-Item -Path $pluginDest -Recurse -Force
    }
    Write-Info "Copying QuestAutocompleter plugin into $pluginDest..."
    Copy-Item -Path $pluginSrc -Destination $pluginDest -Recurse -Force

    Write-Info "Installing dependencies and building Vencord..."
    Push-Location $VencordSrc
    try {
        pnpm install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { throw "pnpm install failed." }
        pnpm build
        if ($LASTEXITCODE -ne 0) { throw "pnpm build failed." }
    } finally {
        Pop-Location
    }

    Copy-DistFolder (Join-Path $VencordSrc "dist")
}

function Ensure-Dist([bool]$forceBuild) {
    if ($forceBuild) {
        Build-FromSource
        return
    }

    $localDist = Find-LocalDist
    if ($localDist) {
        Write-Info "Using prebuilt dist\ from $localDist (no pnpm required)."
        Copy-DistFolder $localDist
    } else {
        Write-Warn "No prebuilt dist\ found next to installer — falling back to building from source."
        Build-FromSource
    }
}

function Ensure-InstallerBin {
    if (-not (Test-Path $InstallerDir)) {
        New-Item -ItemType Directory -Path $InstallerDir -Force | Out-Null
    }
    if (Test-Path $InstallerBin) {
        return
    }

    Write-Info "Downloading official VencordInstallerCli.exe..."
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $InstallerUrl -OutFile $InstallerBin -UseBasicParsing
    Write-Ok "Downloaded VencordInstallerCli.exe"
}

function Invoke-DiscordInstall {
    Ensure-InstallerBin
    Write-Info "Launching VencordInstallerCli.exe with VENCORD_USER_DATA_DIR=$IdleDir (dev install)..."
    Write-Info "Close Discord completely (including system tray) before injecting."
    $env:VENCORD_USER_DATA_DIR = $IdleDir
    $env:VENCORD_DEV_INSTALL = "1"
    & $InstallerBin
    Write-Ok "Done! Start Discord and enable QuestAutocompleter under User Settings -> Vencord -> Plugins."
}

function Invoke-DiscordUninstall {
    Ensure-InstallerBin
    Write-Info "Launching VencordInstallerCli.exe to uninject..."
    $env:VENCORD_USER_DATA_DIR = $IdleDir
    $env:VENCORD_DEV_INSTALL = "1"
    & $InstallerBin -uninstall
    if ($LASTEXITCODE -ne 0) {
        & $InstallerBin
    }
    Write-Ok "Uninstall flow complete."
}

function Show-VesktopSetup {
    Write-Ok "Prebuilt Vencord dist\ is ready at:"
    Write-Host ""
    Write-Host "    $DistTarget" -ForegroundColor White
    Write-Host ""
    Write-Info "In Vesktop: Settings -> Vesktop Settings -> Custom Vencord Location -> paste the path above and restart."
    Write-Warn "Note: PLAY_ON_DESKTOP & STREAM_ON_DESKTOP quest heartbeats require official Discord Desktop."
}

try {
    $action = ""
    if ($Install) { $action = "install" }
    elseif ($Vesktop) { $action = "vesktop" }
    elseif ($Uninstall) { $action = "uninstall" }

    if (-not $action) {
        Write-Host "==========================================" -ForegroundColor Cyan
        Write-Host "      Idlecorder Installer (Windows)      " -ForegroundColor Cyan
        Write-Host "==========================================" -ForegroundColor Cyan
        Write-Host "1) Install / Update on Official Discord Desktop (Recommended)"
        Write-Host "2) Prepare dist\ for Vesktop"
        Write-Host "3) Rebuild from source & Install on Discord Desktop"
        Write-Host "4) Uninstall / Uninject from Discord Desktop"
        Write-Host "5) Quit"
        Write-Host ""
        $choice = Read-Host "Choose an option [1-5]"
        switch ($choice) {
            "1" { $action = "install" }
            "2" { $action = "vesktop" }
            "3" { $action = "install"; $Build = $true }
            "4" { $action = "uninstall" }
            "5" { exit 0 }
            default { throw "Invalid selection." }
        }
    }

    switch ($action) {
        "install" {
            Ensure-Dist ([bool]$Build)
            Invoke-DiscordInstall
        }
        "vesktop" {
            Ensure-Dist ([bool]$Build)
            Show-VesktopSetup
        }
        "uninstall" {
            Invoke-DiscordUninstall
        }
    }
} catch {
    Write-Err $_.Exception.Message
    exit 1
}

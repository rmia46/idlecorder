<#
.SYNOPSIS
    Idlecorder One-Step Installer for Windows.
.DESCRIPTION
    Downloads the latest release bundle (or uses local dist\), closes Discord,
    injects Vencord with VENCORD_DEV_INSTALL=1, auto-enables Idlecorder, and relaunches Discord.
    One-line install:
      irm https://raw.githubusercontent.com/rmia46/idlecorder/main/installers/install.ps1 | iex
#>

param(
    [switch]$Install,
    [switch]$Vesktop,
    [switch]$Uninstall,
    [switch]$Build
)

$ErrorActionPreference = "Stop"

$Repo = "rmia46/idlecorder"
$IdleDir = if ($env:IDLE_DIR) { $env:IDLE_DIR } else { Join-Path $env:LOCALAPPDATA "Idlecorder" }
$DistTarget = Join-Path $IdleDir "dist"
$InstallerDir = Join-Path $IdleDir "installer"
$InstallerBin = Join-Path $InstallerDir "VencordInstallerCli.exe"
$InstallerUrl = "https://github.com/Vencord/Installer/releases/latest/download/VencordInstallerCli.exe"
$VencordSrc = if ($env:VENCORD_SRC) { $env:VENCORD_SRC } else { Join-Path $IdleDir "vencord-src" }
$SettingsDir = Join-Path $env:APPDATA "Vencord\settings"
$SettingsFile = Join-Path $SettingsDir "settings.json"

$ScriptDir = if ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { "" }
$RootDir = if ($ScriptDir) { Split-Path -Parent $ScriptDir } else { "" }

function Write-Info($msg) { Write-Host "[Idlecorder] $msg" -ForegroundColor Cyan }
function Write-Ok($msg)   { Write-Host "[OK] $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "[WARN] $msg" -ForegroundColor Yellow }
function Write-Err($msg)  { Write-Host "[ERROR] $msg" -ForegroundColor Red }

function Find-LocalDist {
    $candidates = @()
    if ($ScriptDir) { $candidates += (Join-Path $ScriptDir "dist") }
    if ($RootDir) { $candidates += (Join-Path $RootDir "dist") }
    foreach ($dir in $candidates) {
        if ((Test-Path $dir) -and (Test-Path (Join-Path $dir "renderer.js"))) {
            return $dir
        }
    }
    return $null
}

function Find-PluginSrc {
    $candidates = @()
    if ($ScriptDir) { $candidates += (Join-Path $ScriptDir "idlecorder") }
    if ($RootDir) { $candidates += (Join-Path $RootDir "idlecorder") }
    foreach ($dir in $candidates) {
        if (Test-Path $dir) { return $dir }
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

function Download-LatestRelease {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Write-Info "Fetching latest Idlecorder release from GitHub ($Repo)..."
    $downloadUrl = $null
    try {
        $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ "User-Agent" = "Idlecorder-Installer" }
    } catch {
        Write-Warn "GitHub Releases API unavailable ($($_.Exception.Message)); trying the public releases feed..."
    }
    if ($release) {
        $asset = $release.assets | Where-Object { $_.name -like "*.zip" } | Select-Object -First 1
        if (-not $asset) {
            throw "No release zip found at https://github.com/$Repo/releases/latest"
        }
        $downloadUrl = $asset.browser_download_url
    } else {
        $feedResponse = Invoke-WebRequest -Uri "https://github.com/$Repo/releases.atom" -UseBasicParsing
        [xml]$feed = $feedResponse.Content
        $ns = New-Object System.Xml.XmlNamespaceManager($feed.NameTable)
        $ns.AddNamespace("atom", "http://www.w3.org/2005/Atom")
        $releaseLink = $feed.SelectSingleNode("/atom:feed/atom:entry/atom:link[@rel='alternate']/@href", $ns)
        if (-not $releaseLink -or $releaseLink.Value -notmatch "/releases/tag/([^/]+)$") {
            throw "Could not find the latest release tag in https://github.com/$Repo/releases.atom"
        }
        $tag = $Matches[1]
        $repoName = $Repo.Substring($Repo.LastIndexOf("/") + 1)
        $assetName = "$repoName-$tag-vencord-build.zip"
        $downloadUrl = "https://github.com/$Repo/releases/download/$tag/$assetName"
    }

    $tmpDir = Join-Path $env:TEMP ("idlecorder-" + [Guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null
    try {
        $zipPath = Join-Path $tmpDir "bundle.zip"
        $extractDir = Join-Path $tmpDir "extracted"
        Write-Info "Downloading $downloadUrl..."
        Invoke-WebRequest -Uri $downloadUrl -OutFile $zipPath -UseBasicParsing
        Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

        $distPath = Join-Path $extractDir "dist"
        if (-not (Test-Path $distPath)) {
            throw "Release bundle did not contain dist\."
        }
        Copy-DistFolder $distPath
    } finally {
        Remove-Item -Path $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Build-FromSource {
    $pluginSrc = Find-PluginSrc
    if (-not $pluginSrc) {
        throw "Could not find idlecorder\ source folder to build."
    }

    foreach ($cmd in @("git", "node")) {
        if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
            throw "$cmd is required for -Build."
        }
    }
    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue) -and (Get-Command corepack -ErrorAction SilentlyContinue)) {
        corepack enable | Out-Null
    }
    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        throw "pnpm is required for -Build. Run: npm install -g pnpm"
    }

    if (-not (Test-Path (Join-Path $VencordSrc ".git"))) {
        Write-Info "Cloning Vencord into $VencordSrc..."
        git clone --depth 1 https://github.com/Vendicated/Vencord.git $VencordSrc
    } else {
        Write-Info "Updating Vencord at $VencordSrc..."
        git -C $VencordSrc pull --ff-only
    }

    $oldPlugin = Join-Path $VencordSrc "src\plugins\questAutocompleter"
    $pluginDest = Join-Path $VencordSrc "src\plugins\idlecorder"
    if (Test-Path $oldPlugin) { Remove-Item -Path $oldPlugin -Recurse -Force }
    if (Test-Path $pluginDest) { Remove-Item -Path $pluginDest -Recurse -Force }
    Copy-Item -Path $pluginSrc -Destination $pluginDest -Recurse -Force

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
        Write-Info "Using local prebuilt dist\ from $localDist."
        Copy-DistFolder $localDist
    } else {
        Download-LatestRelease
    }
}

function Ensure-InstallerBin {
    if (-not (Test-Path $InstallerDir)) {
        New-Item -ItemType Directory -Path $InstallerDir -Force | Out-Null
    }
    if (Test-Path $InstallerBin) { return }
    Write-Info "Downloading official VencordInstallerCli.exe..."
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $InstallerUrl -OutFile $InstallerBin -UseBasicParsing
    Write-Ok "Downloaded VencordInstallerCli.exe"
}

function Enable-PluginInSettings {
    if (-not (Test-Path $SettingsDir)) {
        New-Item -ItemType Directory -Path $SettingsDir -Force | Out-Null
    }
    $data = @{}
    if (Test-Path $SettingsFile) {
        try {
            $json = Get-Content -Path $SettingsFile -Raw | ConvertFrom-Json
            foreach ($prop in $json.PSObject.Properties) {
                $data[$prop.Name] = $prop.Value
            }
        } catch {
            $data = @{}
        }
    }
    if (-not $data.ContainsKey("plugins") -or $null -eq $data["plugins"]) {
        $data["plugins"] = @{}
    }
    $plugins = @{}
    if ($data["plugins"] -is [hashtable]) {
        $plugins = $data["plugins"]
    } else {
        foreach ($prop in $data["plugins"].PSObject.Properties) {
            $plugins[$prop.Name] = $prop.Value
        }
    }
    $entry = @{}
    if ($plugins.ContainsKey("Idlecorder") -and $null -ne $plugins["Idlecorder"]) {
        foreach ($prop in $plugins["Idlecorder"].PSObject.Properties) {
            $entry[$prop.Name] = $prop.Value
        }
    }
    $entry["enabled"] = $true
    $plugins["Idlecorder"] = $entry
    $data["plugins"] = $plugins
    $data | ConvertTo-Json -Depth 12 | Set-Content -Path $SettingsFile -Encoding UTF8
    Write-Ok "Auto-enabled Idlecorder in $SettingsFile"
}

function Close-Discord {
    $procs = Get-Process -Name "Discord" -ErrorAction SilentlyContinue
    if ($procs) {
        Write-Info "Closing running Discord instance..."
        $procs | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
    }
}

function Start-DiscordApp {
    $updateExe = Join-Path $env:LOCALAPPDATA "Discord\Update.exe"
    if (Test-Path $updateExe) {
        Write-Info "Relaunching Discord..."
        Start-Process -FilePath $updateExe -ArgumentList "--processStart", "Discord.exe"
    }
}

function Invoke-DiscordInstall {
    Ensure-InstallerBin
    Close-Discord
    Write-Info "Injecting Idlecorder into Official Discord Desktop..."
    $env:VENCORD_USER_DATA_DIR = $IdleDir
    $env:VENCORD_DEV_INSTALL = "1"
    & $InstallerBin -install -branch stable
    if ($LASTEXITCODE -ne 0) {
        Write-Warn "Non-interactive install failed — opening interactive installer menu..."
        & $InstallerBin
    }
    Enable-PluginInSettings
    Start-DiscordApp
    Write-Ok "Idlecorder is installed and enabled!"
}

function Invoke-DiscordUninstall {
    Ensure-InstallerBin
    Close-Discord
    Write-Info "Uninjecting from Official Discord Desktop..."
    $env:VENCORD_USER_DATA_DIR = $IdleDir
    $env:VENCORD_DEV_INSTALL = "1"
    & $InstallerBin -uninstall -branch stable
    if ($LASTEXITCODE -ne 0) {
        & $InstallerBin
    }
    Write-Ok "Uninstall complete."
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
    elseif (-not $ScriptDir) {
        # Piped via irm | iex -> default to automatic install
        $action = "install"
    }

    if (-not $action) {
        Write-Host "==========================================" -ForegroundColor Cyan
        Write-Host "      Idlecorder Installer (Windows)      " -ForegroundColor Cyan
        Write-Host "==========================================" -ForegroundColor Cyan
        Write-Host "1) Install / Update on Official Discord Desktop (Auto)"
        Write-Host "2) Prepare dist\ for Vesktop"
        Write-Host "3) Build from local source & Install"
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

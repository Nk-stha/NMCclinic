# build-cpanel-update.ps1
# Builds a cPanel-safe update ZIP that EXCLUDES user data and config,
# so existing uploads, .env, and database on the cPanel server are preserved.
#
# Usage (run from C:\xampp\htdocs\NMCclinic):
#   powershell -ExecutionPolicy Bypass -File build-cpanel-update.ps1
#
# Output: NMCclinic-update.zip in the project root.

$ErrorActionPreference = 'Stop'

# Use a plain string path (Get-Location returns a PathInfo object otherwise).
$projectRoot = (Get-Location).Path
$zipName     = 'NMCclinic-update.zip'
$staging     = Join-Path $env:TEMP 'nmc-cpanel-staging'

# ---------- Read exclusion list from .cpanelignore ----------
$ignoreFile = Join-Path $projectRoot '.cpanelignore'
$excludePatterns = @()
if (Test-Path $ignoreFile) {
    Get-Content $ignoreFile | ForEach-Object {
        $line = $_.Trim()
        # skip blank lines and comments
        if ($line -eq '' -or $line.StartsWith('#')) { return }
        $excludePatterns += $line
    }
}

function Test-Excluded {
    param([string]$Path)

    # Relative path from project root, normalized to forward slashes.
    $relative = $Path.Substring($projectRoot.Length).TrimStart('/', '\')
    $relNorm  = $relative -replace '\\', '/'

    foreach ($pat in $excludePatterns) {
        $p = $pat.TrimEnd('/')
        if ($p -eq '') { continue }

        # Exact file match (e.g. .env, db.sql, Dockerfile)
        if ($relNorm -eq $p) { return $true }

        # Directory prefix match (e.g. uploads/, docs/, migrations/)
        if ($pat.EndsWith('/')) {
            if ($relNorm -eq $p -or $relNorm.StartsWith($p + '/')) { return $true }
        }

        # Suffix wildcard (e.g. *.log, *.bak)
        if ($p.StartsWith('*')) {
            $suffix = $p.Substring(1)
            if ($relNorm.EndsWith($suffix)) { return $true }
        }

        # Prefix wildcard (e.g. foo*)
        if ($p.EndsWith('*')) {
            $prefix = $p.Substring(0, $p.Length - 1)
            if ($relNorm.StartsWith($prefix)) { return $true }
        }
    }

    return $false
}

# ---------- Clean staging ----------
if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
New-Item -ItemType Directory -Path $staging -Force | Out-Null

# ---------- Copy allowed files to staging ----------
$files = Get-ChildItem -Path $projectRoot -Recurse -File |
    Where-Object { -not (Test-Excluded $_.FullName) } |
    Where-Object { $_.FullName -notlike '*.git*' }

foreach ($file in $files) {
    $rel = $file.FullName.Substring($projectRoot.Length).TrimStart('/', '\')
    $dest = Join-Path $staging $rel
    $destDir = Split-Path $dest -Parent
    if ($destDir -and -not (Test-Path $destDir)) {
        New-Item -ItemType Directory -Path $destDir -Force | Out-Null
    }
    Copy-Item $file.FullName -Destination $dest -Force
}

# ---------- Build ZIP from staging ----------
$zipPath = Join-Path $projectRoot $zipName
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }

Set-Location $staging
Compress-Archive -Path * -DestinationPath $zipPath -Force
Set-Location $projectRoot

# ---------- Cleanup ----------
Remove-Item $staging -Recurse -Force

Write-Host "Build complete: $zipPath" -ForegroundColor Green
Write-Host "Excluded (preserved on cPanel): uploads/, .env, db.sql, migrations/, docker/*, docs/, plan/, tests/" -ForegroundColor Gray

param([string]$HerdrHome)
$ErrorActionPreference = 'Stop'
if (-not $HerdrHome) {
    if ($env:HERDR_APP_HOME) { $HerdrHome = $env:HERDR_APP_HOME }
    elseif ($env:XDG_CONFIG_HOME) { $HerdrHome = Join-Path $env:XDG_CONFIG_HOME 'herdr-app' }
    else { $HerdrHome = Join-Path $HOME '.config/herdr-app' }
}
$source = Join-Path $PSScriptRoot 'mods'
if (-not (Test-Path -LiteralPath $source -PathType Container)) { throw "Saved mods directory not found: $source" }
$mods = @(Get-ChildItem -LiteralPath $source -Directory)
if ($mods.Count -eq 0) { throw "No saved mods found in $source" }
$destination = Join-Path $HerdrHome 'mods'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$installed = 0
$skipped = 0
foreach ($mod in $mods) {
    $target = Join-Path $destination $mod.Name
    if (Test-Path -LiteralPath $target) {
        Write-Host "Skipped existing mod: $($mod.Name)"
        $skipped++
        continue
    }
    Copy-Item -LiteralPath $mod.FullName -Destination $target -Recurse
    Write-Host "Installed: $($mod.Name)"
    $installed++
}
Write-Host "Done. Installed: $installed; skipped: $skipped. Destination: $destination"

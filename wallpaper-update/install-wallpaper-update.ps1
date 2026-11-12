# Installs this update into the Lyrics wallpaper: Unison and Better Lyrics as sources, syllable timing,
# held words, credits, and the app's translation request (see README.txt in this folder).
#
#   .\install-wallpaper-update.ps1          install (the files replaced are backed up first)
#   .\install-wallpaper-update.ps1 -Undo    put the files back as they were before the last install
#
# It replaces index.html, README.txt, project.json and helper\lyrics-helper.cs, adds lyrics-sources.js,
# and rebuilds and restarts the background helper. helper\token.js (the helper's key) is never read,
# copied or changed. Your settings in Wallpaper Engine stay as they are.
param(
  [string]$Wallpaper = 'F:\SteamLibrary\steamapps\common\wallpaper_engine\projects\myprojects\lyrics-wallpaper',
  [switch]$Undo,
  [switch]$Force,
  [switch]$NoRestart   # leave the running helper alone (for trying this script on a copy of the wallpaper)
)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$backupRoot = Join-Path $env:LOCALAPPDATA 'telnes-wallpaper-backup'
$files = @('index.html', 'README.txt', 'project.json', 'helper\lyrics-helper.cs')
$added = @('lyrics-sources.js')
# The live files this update was made from (2026-11-12). If one has changed since, the update would
# overwrite that change, so the install stops instead (-Force goes ahead anyway).
$madeFrom = @{
  'index.html'              = '94AE08671C90548D1C2222937D20535EB742FA59AE60767402F90244C4C2BC90'
  'README.txt'              = '031970AC58BEF7D0E90509C8598822639AC611C2A28656EE44E8658AFB79B751'
  'project.json'            = '90F7289F3413FEEEDF5B40936BD432249A2C786B9042B4E47E58136EB44B1801'
  'helper\lyrics-helper.cs' = 'A57D6C97CA0077112590F5EFFD7966BFFB26520D73B073A25951F808521DA5BC'
}

if (-not (Test-Path (Join-Path $Wallpaper 'index.html'))) { throw "No wallpaper found at $Wallpaper" }

function Stop-Helper {
  $was = [bool](Get-Process -Name 'lyrics-helper' -ErrorAction SilentlyContinue)
  Get-Process -Name 'lyrics-helper' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 600
  return $was
}
function Start-Helper {
  $exe = Join-Path $Wallpaper 'helper\lyrics-helper.exe'
  if (Test-Path $exe) { Start-Process -FilePath $exe -WorkingDirectory (Join-Path $Wallpaper 'helper') }
}
function Build-Helper {
  $fw = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
  $out = Join-Path $Wallpaper 'helper\lyrics-helper.exe'
  & (Join-Path $fw 'csc.exe') /nologo /target:winexe /optimize+ /out:"$out" /r:System.Web.Extensions.dll /r:System.Core.dll (Join-Path $Wallpaper 'helper\lyrics-helper.cs') | Out-Null
  return ($LASTEXITCODE -eq 0)
}

if ($Undo) {
  $last = Get-ChildItem $backupRoot -Directory -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1
  if (-not $last) { throw 'No backup found: nothing to undo.' }
  $was = if ($NoRestart) { $false } else { Stop-Helper }
  foreach ($f in $files + @('helper\lyrics-helper.exe')) {
    $src = Join-Path $last.FullName $f
    if (Test-Path $src) { Copy-Item $src (Join-Path $Wallpaper $f) -Force }
  }
  foreach ($f in $added) { if (-not (Test-Path (Join-Path $last.FullName $f))) { Remove-Item (Join-Path $Wallpaper $f) -ErrorAction SilentlyContinue } }
  if ($was) { Start-Helper }
  "Put back the wallpaper's files from $($last.FullName)."
  'Wallpaper Engine picks the change up by itself; if not, choose another wallpaper and then Lyrics again.'
  return
}

if (-not $Force) {
  $changed = @($files | Where-Object { (Get-FileHash (Join-Path $Wallpaper $_) -Algorithm SHA256).Hash -ne $madeFrom[$_] })
  $already = @($changed | Where-Object { (Get-FileHash (Join-Path $Wallpaper $_) -Algorithm SHA256).Hash -eq (Get-FileHash (Join-Path $here $_) -Algorithm SHA256).Hash })
  if ($changed.Count -gt 0 -and $already.Count -eq $changed.Count -and (Test-Path (Join-Path $Wallpaper 'lyrics-sources.js'))) { 'This update is already installed.'; return }
  if ($changed.Count -gt 0) { throw "These files of the wallpaper have changed since the update was made: $($changed -join ', '). Nothing was installed. (-Force installs anyway and overwrites them; they are backed up first.)" }
}

# Back up what's replaced (not token.js: the key never leaves the helper's folder).
$backup = Join-Path $backupRoot (Get-Date -Format 'yyyy-MM-dd_HH-mm-ss')
New-Item -ItemType Directory -Force (Join-Path $backup 'helper') | Out-Null
foreach ($f in $files + $added + @('helper\lyrics-helper.exe')) {
  $src = Join-Path $Wallpaper $f
  if (Test-Path $src) { Copy-Item $src (Join-Path $backup $f) -Force }
}

$was = if ($NoRestart) { $false } else { Stop-Helper }
foreach ($f in $files + $added) { Copy-Item (Join-Path $here $f) (Join-Path $Wallpaper $f) -Force }
$built = Build-Helper
if (-not $built) {
  # The new helper didn't build: keep the old one running (the wallpaper then asks Unison and LRCLIB only).
  $old = Join-Path $backup 'helper\lyrics-helper.exe'
  if (Test-Path $old) { Copy-Item $old (Join-Path $Wallpaper 'helper\lyrics-helper.exe') -Force }
}
if ($was) { Start-Helper }

"Installed into $Wallpaper"
"Backup of the files replaced: $backup"
if ($built) { 'The background helper was rebuilt' + $(if ($was) { ' and is running again.' } else { ' (it was not running, so it was not started).' }) }
else { 'The background helper could NOT be rebuilt: the old one is kept, so Better Lyrics is not asked and credits show their address instead of opening it.' }
'Wallpaper Engine picks the change up by itself; if not, choose another wallpaper and then Lyrics again.'
'To go back: .\install-wallpaper-update.ps1 -Undo'

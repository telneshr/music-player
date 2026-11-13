# Installs this folder's version of the Lyrics wallpaper into Wallpaper Engine's folder
# (see README.txt here for what it does).
#
#   .\install-wallpaper-update.ps1          install (the files replaced are backed up first)
#   .\install-wallpaper-update.ps1 -Undo    put the files back as they were before the last install
#
# It replaces index.html, README.txt, project.json and helper\lyrics-helper.cs, and adds
# lyrics-sources.js, vis-sphere.js and vis-blob.js. The background helper is rebuilt and restarted
# only when its source changed. helper\token.js (the helper's key) is never read, copied or
# changed. Your settings in Wallpaper Engine stay as they are.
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
$added = @('lyrics-sources.js', 'vis-sphere.js', 'vis-blob.js')
$helperSource = 'helper\lyrics-helper.cs'
# The live files this version was made from (2026-11-13, after the fourth update). If one has changed
# since, installing would overwrite that change, so the install stops instead (-Force goes ahead).
$madeFrom = @{
  'index.html'              = '8BDCF87E8DF4B6155C6A1F4DAEA43E0707D80B918961234DA2C16369E84BFD5E'
  'README.txt'              = '3AE05B4DC495C115590DDE2FB6BB7DFE22D2C3B3CF3B77E1FEACDA1185BA7005'
  'project.json'            = '71E5D94EFC7B8AFBEBABDF9EA943581C901483F6CA39F8A6748E25A3B3582E3B'
  'helper\lyrics-helper.cs' = 'EDF9BD24CC5763A0D407DDCAC01A43A80A9BFD8D6061492EBD09DE4F2A8DCC44'
}

if (-not (Test-Path (Join-Path $Wallpaper 'index.html'))) { throw "No wallpaper found at $Wallpaper" }
function Hash($path) { if (Test-Path $path) { (Get-FileHash $path -Algorithm SHA256).Hash } else { '' } }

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
  $helperBack = (Hash (Join-Path $last.FullName 'helper\lyrics-helper.exe')) -ne (Hash (Join-Path $Wallpaper 'helper\lyrics-helper.exe'))
  $was = if ($NoRestart -or -not $helperBack) { $false } else { Stop-Helper }
  foreach ($f in $files + @('helper\lyrics-helper.exe')) {
    $src = Join-Path $last.FullName $f
    if ((Test-Path $src) -and ($helperBack -or $f -ne 'helper\lyrics-helper.exe')) { Copy-Item $src (Join-Path $Wallpaper $f) -Force }
  }
  foreach ($f in $added) {
    $src = Join-Path $last.FullName $f
    if (Test-Path $src) { Copy-Item $src (Join-Path $Wallpaper $f) -Force } else { Remove-Item (Join-Path $Wallpaper $f) -ErrorAction SilentlyContinue }
  }
  if ($was) { Start-Helper }
  "Put back the wallpaper's files from $($last.FullName)."
  'Wallpaper Engine picks the change up by itself; if not, choose another wallpaper and then Lyrics again.'
  return
}

$same = @($files + $added | Where-Object { (Hash (Join-Path $Wallpaper $_)) -eq (Hash (Join-Path $here $_)) })
if ($same.Count -eq ($files.Count + $added.Count)) { 'This version is already installed.'; return }
if (-not $Force) {
  # (A file that already is this version's, or still is what this version was made from, is fine.)
  $changed = @($files | Where-Object { $h = Hash (Join-Path $Wallpaper $_); $h -ne $madeFrom[$_] -and $h -ne (Hash (Join-Path $here $_)) })
  if ($changed.Count -gt 0) { throw "These files of the wallpaper have changed since this version was made: $($changed -join ', '). Nothing was installed. (-Force installs anyway and overwrites them; they are backed up first.)" }
}

# Back up what's replaced (not token.js: the key never leaves the helper's folder).
$backup = Join-Path $backupRoot (Get-Date -Format 'yyyy-MM-dd_HH-mm-ss')
New-Item -ItemType Directory -Force (Join-Path $backup 'helper') | Out-Null
foreach ($f in $files + $added + @('helper\lyrics-helper.exe')) {
  $src = Join-Path $Wallpaper $f
  if (Test-Path $src) { Copy-Item $src (Join-Path $backup $f) -Force }
}

# The helper is only rebuilt when its source is different (or it was never built).
$rebuild = ((Hash (Join-Path $Wallpaper $helperSource)) -ne (Hash (Join-Path $here $helperSource))) -or -not (Test-Path (Join-Path $Wallpaper 'helper\lyrics-helper.exe'))
$was = if ($NoRestart -or -not $rebuild) { $false } else { Stop-Helper }
foreach ($f in $files + $added) { Copy-Item (Join-Path $here $f) (Join-Path $Wallpaper $f) -Force }
$built = $true
if ($rebuild) {
  $built = Build-Helper
  if (-not $built) {
    # The new helper didn't build: keep the old one running (the wallpaper then asks Unison and LRCLIB only).
    $old = Join-Path $backup 'helper\lyrics-helper.exe'
    if (Test-Path $old) { Copy-Item $old (Join-Path $Wallpaper 'helper\lyrics-helper.exe') -Force }
  }
}
if ($was) { Start-Helper }

"Installed into $Wallpaper"
"Backup of the files replaced: $backup"
if (-not $rebuild) { 'The background helper is unchanged, and was left running as it was.' }
elseif ($built) { 'The background helper was rebuilt' + $(if ($was) { ' and is running again.' } else { ' (it was not running, so it was not started).' }) }
else { 'The background helper could NOT be rebuilt: the old one is kept, so Better Lyrics is not asked and credits show their address instead of opening it.' }
'Wallpaper Engine picks the change up by itself; if not, choose another wallpaper and then Lyrics again.'
'To go back: .\install-wallpaper-update.ps1 -Undo'

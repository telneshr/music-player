# Makes the ready-made download for GitHub's Releases page: telnes built with everything it needs (no .NET
# to install), the installer, and a double-click file to run it. Writes telnes-windows-x64.zip next to
# this script (not part of the code: upload it on the Releases page).
$ErrorActionPreference = 'Stop'
$work = Join-Path $env:TEMP 'telnes-release'
$folder = Join-Path $work 'telnes'
$zip = Join-Path $PSScriptRoot 'telnes-windows-x64.zip'
if (Test-Path $work) { Remove-Item $work -Recurse -Force -Confirm:$false }
New-Item -ItemType Directory -Force $folder | Out-Null

$project = Join-Path $PSScriptRoot 'src\YTMusicDesktop\YTMusicDesktop.csproj'
dotnet publish $project -c Release -r win-x64 --self-contained true -o (Join-Path $folder 'app') -v quiet -nologo
if ($LASTEXITCODE -ne 0) { throw 'The build failed, so no download was made.' }
# Debug symbols aren't needed to run it.
Get-ChildItem (Join-Path $folder 'app') -Recurse -Filter *.pdb | Remove-Item -Force -Confirm:$false

Copy-Item (Join-Path $PSScriptRoot 'install.ps1') $folder
Set-Content (Join-Path $folder 'Install telnes.cmd') -Encoding ascii -Value @'
@echo off
rem Installs telnes for this Windows user (no administrator rights needed), then starts it.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
if errorlevel 1 (pause & exit /b 1)
start "" "%LOCALAPPDATA%\Programs\telnes\telnes.exe"
'@
Set-Content (Join-Path $folder 'Uninstall telnes.cmd') -Encoding ascii -Value @'
@echo off
rem Removes telnes. Sign-ins and settings stay in %LOCALAPPDATA%\YTMusicDesktop.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Uninstall
pause
'@

if (Test-Path $zip) { Remove-Item $zip -Force -Confirm:$false }
Compress-Archive -Path $folder -DestinationPath $zip
Remove-Item $work -Recurse -Force -Confirm:$false
"Made $zip ({0:N0} MB)" -f ((Get-Item $zip).Length / 1MB)

# Installs telnes for this Windows user: no administrator rights needed. From the ready-made download it
# only copies telnes; from the source code it builds it first.
# Your sign-in, settings and Gemini key are kept in a separate folder, so reinstalling keeps them.
# To remove it: run this script with -Uninstall.
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$target = Join-Path $env:LOCALAPPDATA 'Programs\telnes'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'telnes.lnk'
$startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'telnes.lnk'
$appIdKey = 'HKCU:\Software\Classes\AppUserModelId\telnes.Music'

# Asks telnes to close by itself, so the song playing goes on after the update (see App.xaml.cs).
function Request-TelnesClose {
    try { $ask = [Threading.EventWaitHandle]::OpenExisting('Local\YTMusicDesktop.Update') } catch { return } # (not running, or older)
    [void]$ask.Set()
    $ask.Dispose()
    $until = (Get-Date).AddSeconds(8)
    while ((Get-Date) -lt $until -and (Get-Process telnes -ErrorAction SilentlyContinue)) { Start-Sleep -Milliseconds 200 }
}

function Stop-Telnes {
    Get-Process telnes, YTMusicDesktop -ErrorAction SilentlyContinue | Stop-Process -Force -Confirm:$false
    Start-Sleep -Seconds 2
}

if ($Uninstall) {
    Stop-Telnes
    Remove-Item $desktop, $startMenu -ErrorAction SilentlyContinue
    if (Test-Path $appIdKey) { Remove-Item $appIdKey }
    Remove-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name telnes -ErrorAction SilentlyContinue
    if (Test-Path $target) { Remove-Item $target -Recurse -Force -Confirm:$false }
    Write-Output 'Removed telnes. Your sign-in and settings are still in %LOCALAPPDATA%\YTMusicDesktop.'
    return
}

$output = Join-Path $env:TEMP 'telnes-publish'
if (Test-Path $output) { Remove-Item $output -Recurse -Force -Confirm:$false }
$ready = Join-Path $PSScriptRoot 'app'
if (Test-Path (Join-Path $ready 'telnes.exe')) {
    # The ready-made download (see release.ps1): telnes is already built, so it's only copied.
    Copy-Item $ready $output -Recurse
} else {
    # The source code: build it first (needs the .NET 10 SDK).
    $project = Join-Path $PSScriptRoot 'src\YTMusicDesktop\YTMusicDesktop.csproj'
    dotnet publish $project -c Release -o $output -v quiet -nologo
    if ($LASTEXITCODE -ne 0) { throw 'The build failed, so nothing was installed.' }
}

Request-TelnesClose
Stop-Telnes
if (Test-Path $target) { Remove-Item $target -Recurse -Force -Confirm:$false }
New-Item -ItemType Directory -Force (Split-Path $target) | Out-Null
Move-Item $output $target

$exe = Join-Path $target 'telnes.exe'
$shell = New-Object -ComObject WScript.Shell
foreach ($path in @($desktop, $startMenu)) {
    $link = $shell.CreateShortcut($path)
    $link.TargetPath = $exe
    $link.WorkingDirectory = $target
    $link.IconLocation = "$exe,0"
    $link.Description = 'telnes music player'
    $link.Save()
}

# The name and icon Windows shows for this app in its media controls.
New-Item -Path $appIdKey -Force | Out-Null
Set-ItemProperty $appIdKey -Name DisplayName -Value 'telnes'
Set-ItemProperty $appIdKey -Name IconUri -Value (Join-Path $target 'ui\icon.png')

Write-Output "Installed to $target"

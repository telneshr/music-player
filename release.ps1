# Makes the download for GitHub's Releases page: telnes-setup.exe, one file that installs, updates and
# removes telnes (see src\TelnesSetup). It carries telnes built with everything it needs (no .NET to install).
# Upload telnes-setup.exe to a release tagged v<version> (the <Version> in YTMusicDesktop.csproj); telnes'
# automatic updates look for exactly that file name on the newest release.
$ErrorActionPreference = 'Stop'
$work = Join-Path $env:TEMP 'telnes-release'
$app = Join-Path $work 'app'
$zip = Join-Path $work 'telnes.zip'
$out = Join-Path $PSScriptRoot 'telnes-setup.exe'
if (Test-Path $work) { Remove-Item $work -Recurse -Force -Confirm:$false }
New-Item -ItemType Directory -Force $app | Out-Null

$project = Join-Path $PSScriptRoot 'src\YTMusicDesktop\YTMusicDesktop.csproj'
$version = ([xml](Get-Content $project)).Project.PropertyGroup.Version | Where-Object { $_ } | Select-Object -First 1
$setupProject = Join-Path $PSScriptRoot 'src\TelnesSetup\TelnesSetup.csproj'
$setupVersion = ([xml](Get-Content $setupProject)).Project.PropertyGroup.Version | Where-Object { $_ } | Select-Object -First 1
if ($version -ne $setupVersion) { throw "telnes is $version but setup is ${setupVersion}: give both the same <Version>." }

dotnet publish $project -c Release -r win-x64 --self-contained true -o $app -v quiet -nologo
if ($LASTEXITCODE -ne 0) { throw 'The build failed, so no download was made.' }
Get-ChildItem $app -Recurse -Filter *.pdb | Remove-Item -Force -Confirm:$false # (debug symbols aren't needed)
Set-Content (Join-Path $app 'version.txt') $version -Encoding ascii -NoNewline
Compress-Archive -Path (Join-Path $app '*') -DestinationPath $zip -CompressionLevel Optimal

dotnet build $setupProject -c Release -o (Join-Path $work 'setup') -v quiet -nologo
if ($LASTEXITCODE -ne 0) { throw 'The setup program failed to build, so no download was made.' }

# telnes' own programs mustn't hold this Windows account's folder (and so its name).
foreach ($file in "$app\telnes.dll", "$app\telnes.exe", "$work\setup\telnes-setup.exe") {
    $bytes = [IO.File]::ReadAllBytes($file)
    foreach ($text in [Text.Encoding]::UTF8.GetString($bytes), [Text.Encoding]::Unicode.GetString($bytes)) {
        if ($text.IndexOf($env:USERPROFILE, [StringComparison]::OrdinalIgnoreCase) -ge 0) { throw "$file holds the path $env:USERPROFILE, so no download was made." }
    }
}

# [setup program][telnes zip][the zip's length, 8 bytes]["TLNSPAY1"] (read by TelnesSetup\Payload.cs)
$f = [IO.File]::Create($out)
try {
    $s = [IO.File]::OpenRead((Join-Path $work 'setup\telnes-setup.exe')); $s.CopyTo($f); $s.Close()
    $z = [IO.File]::OpenRead($zip); $length = $z.Length; $z.CopyTo($f); $z.Close()
    $f.Write([BitConverter]::GetBytes([long]$length), 0, 8)
    $mark = [Text.Encoding]::ASCII.GetBytes('TLNSPAY1'); $f.Write($mark, 0, 8)
} finally { $f.Close() }
Remove-Item $work -Recurse -Force -Confirm:$false

"Made telnes-setup.exe for version $version ({0:N0} MB). Upload it to a release tagged v$version." -f ((Get-Item $out).Length / 1MB)
"SHA-256: " + (Get-FileHash $out -Algorithm SHA256).Hash

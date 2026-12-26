# Record real sound on a real Windows with nobody at it, for CI only.
#
#     windows/check-devices.ps1 <path to recording_test.exe>
#
# It plays a tone into a cable that ends in a microphone, turns the microphone
# switch on and off, and fails unless each side heard what it should.
param([Parameter(Mandatory)][string]$Test)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'CI only: this changes who may use the microphone' }

$Test = (Resolve-Path $Test).Path
Get-CimInstance Win32_OperatingSystem | Format-List Caption, BuildNumber
Get-PnpDevice -Class AudioEndpoint -ErrorAction SilentlyContinue | Format-Table Status, FriendlyName

$consent = 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone'
function Set-Microphone([string]$Value) {
  foreach ($key in $consent, "$consent\NonPackaged") {
    New-Item -Path $key -Force | Out-Null
    Set-ItemProperty -Path $key -Name Value -Value $Value
  }
  Start-Sleep 1
}

$tone = Join-Path $env:RUNNER_TEMP 'tone.wav'
$stream = [IO.File]::Create($tone)
$out = [IO.BinaryWriter]::new($stream)
$frames = 48000 * 10
$out.Write([Text.Encoding]::ASCII.GetBytes('RIFF')); $out.Write([int](36 + $frames * 4))
$out.Write([Text.Encoding]::ASCII.GetBytes('WAVEfmt ')); $out.Write([int]16)
$out.Write([int16]1); $out.Write([int16]2); $out.Write([int]48000); $out.Write([int](48000 * 4))
$out.Write([int16]4); $out.Write([int16]16)
$out.Write([Text.Encoding]::ASCII.GetBytes('data')); $out.Write([int]($frames * 4))
for ($n = 0; $n -lt $frames; $n++) {
  $value = [int16](9000 * [Math]::Sin(2 * [Math]::PI * 1000 * $n / 48000))
  $out.Write($value); $out.Write($value)
}
$out.Dispose()

$script:failed = $false
function Test-Case([string]$Name, [int]$Seconds, [string[]]$Expect) {
  Write-Host "== $Name"
  $report = (& $Test --seconds $Seconds --expect-hz 1000 2>&1 | Out-String)
  Write-Host $report
  foreach ($text in $Expect) {
    if ($report.Contains($text)) { Write-Host "ok: ${Name}: $text" }
    else { Write-Host "::error::${Name}: expected `"$text`""; $script:failed = $true }
  }
}

Set-Microphone 'Allow'
# Nothing plays, and the recording still lasts as long as it should.
Test-Case 'quiet' 12 @('own sound: NOT HEARD (12.')

$player = Start-Process pwsh -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile', '-Command',
  "`$p = [System.Media.SoundPlayer]::new('$tone'); while (`$true) { `$p.PlaySync() }"
try {
  Start-Sleep 4
  Test-Case 'both' 8 @('Your microphone: HEARD', 'own sound: HEARD')
  Set-Microphone 'Deny'
  Test-Case 'no-microphone' 3 @('The microphone was not allowed')
} finally {
  Set-Microphone 'Allow'
  Stop-Process -Id $player.Id -Force -ErrorAction SilentlyContinue
}
if ($script:failed) { exit 1 }
exit 0

$ErrorActionPreference = 'Stop'
$env:CONTEXT_QUIT_PROOF = Join-Path $env:RUNNER_TEMP "quit-handler-$env:QUIT_VARIANT.txt"
$profile = Join-Path $env:RUNNER_TEMP "quit-profile-$env:QUIT_VARIANT"
$exe = Join-Path $env:GITHUB_WORKSPACE 'apps/desktop-tauri/target/release/Context.exe'
$process = Start-Process -FilePath $exe -ArgumentList @('--fake-signals', "--user-data-dir=$profile") -PassThru
try {
  $shell = New-Object -ComObject WScript.Shell
  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1
    $process.Refresh()
    if ($process.HasExited) { throw "App exited before Quit with $($process.ExitCode)" }
    if ($process.MainWindowHandle -ne 0 -and $shell.AppActivate($process.Id)) { $ready = $true; break }
  }
  if (-not $ready) { throw 'Could not focus the app window' }
  Start-Sleep -Seconds 15
  $shell.AppActivate($process.Id) | Out-Null
  $shell.SendKeys('^q')
  if (-not $process.WaitForExit(60000)) { throw 'Normal Ctrl+Q did not quit the app' }
  Write-Host "Normal Ctrl+Q exited with code $($process.ExitCode)"
  if ($process.ExitCode -ne 0) { throw 'Normal Quit failed' }
  $handlerRan = Test-Path $env:CONTEXT_QUIT_PROOF
  Write-Host "Exit handler marker present: $handlerRan; variant: $env:QUIT_VARIANT"
  if ($env:QUIT_VARIANT -eq 'before' -and -not $handlerRan) { throw 'Baseline did not demonstrate handler invocation' }
  if ($env:QUIT_VARIANT -eq 'after' -and $handlerRan) { throw 'Fixed app still ran handler' }
} finally {
  if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
}

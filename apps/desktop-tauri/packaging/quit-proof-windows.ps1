$ErrorActionPreference = 'Stop'
$env:CONTEXT_QUIT_PROOF = Join-Path $env:RUNNER_TEMP "quit-handler-$env:QUIT_VARIANT.txt"
$profile = Join-Path $env:RUNNER_TEMP "quit-profile-$env:QUIT_VARIANT"
$exe = Join-Path $env:GITHUB_WORKSPACE 'apps/desktop-tauri/target/release/Context.exe'
$process = Start-Process -FilePath $exe -ArgumentList @('--fake-signals', "--user-data-dir=$profile") -PassThru
try {
  if (-not $process.WaitForExit(90000)) { throw 'Normal shutdown path did not finish' }
  Write-Host "Normal shutdown path exited with code $($process.ExitCode)"
  if ($process.ExitCode -ne 0) { throw 'Normal Quit failed' }
  $handlerRan = Test-Path $env:CONTEXT_QUIT_PROOF
  Write-Host "Exit handler marker present: $handlerRan; variant: $env:QUIT_VARIANT"
  if ($env:QUIT_VARIANT -eq 'before' -and -not $handlerRan) { throw 'Baseline did not demonstrate handler invocation' }
  if ($env:QUIT_VARIANT -eq 'after' -and $handlerRan) { throw 'Fixed app still ran handler' }
} finally {
  if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
}

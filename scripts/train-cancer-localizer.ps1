# Use the managed interpreter when Windows Application Control blocks .venv/python.exe.
param(
    [switch]$Busi,
    [string]$Dataset,
    [int]$Epochs = 60,
    [int]$Size = 192,
    [string]$Output
)
$ErrorActionPreference = 'Stop'
if ($Busi.IsPresent -eq [bool]$Dataset) { throw 'Choose -Busi or -Dataset <cohort.json>.' }
$taskService = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\ai-service')).Path
$taskPython = Join-Path $env:APPDATA 'uv\python\cpython-3.12-windows-x86_64-none\python.exe'
if (-not (Test-Path -LiteralPath $taskPython)) { $taskPython = (& uv python find 3.12).Trim() }
$taskArguments = @('scripts/train-cancer-localizer.py', '--epochs', "$Epochs", '--size', "$Size")
if ($Busi) { $taskArguments += '--busi' }
else { $taskArguments += @('--dataset', (Resolve-Path -LiteralPath $Dataset).Path) }
if ($Output) { $taskArguments += @('--output', [IO.Path]::GetFullPath($Output)) }
$env:PYTHONPATH = Join-Path $taskService '.venv\Lib\site-packages'
$env:PYTHONDONTWRITEBYTECODE = '1'
Push-Location $taskService
try {
    & $taskPython @taskArguments
    $taskExitCode = $LASTEXITCODE
} finally { Pop-Location }
exit $taskExitCode

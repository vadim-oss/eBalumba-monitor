$ErrorActionPreference = 'Stop'

function Test-NugetAvailable {
    return [bool](Get-Command nuget -ErrorAction SilentlyContinue)
}

if (Test-NugetAvailable) {
    Write-Host "nuget.exe is already available: $(Get-Command nuget | Select-Object -ExpandProperty Source)"
    exit 0
}

Write-Host "nuget.exe not found. Installing Microsoft.NuGet via winget..."
# winget shows the package and source agreements; accept them in the prompt.
winget install --id Microsoft.NuGet -e

if (-not (Test-NugetAvailable)) {
    Write-Host ""
    Write-Host "nuget.exe is still not on PATH."
    Write-Host "Restart the terminal or run from a new shell, then retry:"
    Write-Host "  flutter run -d windows"
    exit 1
}

Write-Host "nuget.exe installed: $(Get-Command nuget | Select-Object -ExpandProperty Source)"

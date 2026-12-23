#!/bin/bash
# usage: pushrun.sh <local-file> <win-dest-abs>
set -e
L="$1"; D="$2"
base=$(basename "$L")
scp -P 12223 -o StrictHostKeyChecking=no "$L" "Administrator@127.0.0.1:$base" >/dev/null
cat > /tmp/_pushrun.ps1 <<PS1
\$ErrorActionPreference='Continue'
Move-Item -Force -Path (Join-Path \$env:USERPROFILE '$base') -Destination '$D'
Write-Output "PUSHED=$D"
Get-Item '$D' | Select-Object Length,LastWriteTime | Format-List | Out-String
PS1
tools/winrun.sh /tmp/_pushrun.ps1 90

#!/bin/bash
# usage: mcprun.sh <ToolName> <local-args.json> <outname.json> [mjs]
tool="$1"; f="$2"; o="$3"; js="${4:-call.mjs}"
base=$(basename "$f")
scp -P 12223 -o StrictHostKeyChecking=no "$f" "Administrator@127.0.0.1:$base" >/dev/null || { echo "SCP_FAIL"; exit 1; }
cat > /tmp/_mcp.ps1 <<PS1
\$ErrorActionPreference='Stop'
Set-Location C:\Users\Administrator\Documents\GhostBench
Move-Item -Force -Path (Join-Path \$env:USERPROFILE '$base') -Destination '_cap\\$base'
node $js $tool '_cap\\$base' | Out-File -Encoding utf8 '_cap\\$o'
Get-Content '_cap\\$o' -Raw
PS1
tools/winrun.sh /tmp/_mcp.ps1 180

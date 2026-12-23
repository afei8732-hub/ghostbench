#!/bin/bash
# usage: caprun.sh <local-args.json> <win-jpg-abs> <local-out.jpg>
f="$1"; winout="$2"; lout="$3"
base=$(basename "$f")
scp -P 12223 -o StrictHostKeyChecking=no "$f" "Administrator@127.0.0.1:$base" >/dev/null
cat > /tmp/_cap.ps1 <<PS1
Set-Location C:\Users\Administrator\Documents\GhostBench
Move-Item -Force -Path (Join-Path \$env:USERPROFILE '$base') -Destination '_cap\$base'
node cap.mjs CaptureRuntimeViewTool '_cap\$base' '$winout'
PS1
tools/winrun.sh /tmp/_cap.ps1 120 | head -c 1200
scp -P 12223 -o StrictHostKeyChecking=no Administrator@127.0.0.1:"${winout#C:/}" "$lout" 2>/dev/null || scp -P 12223 -o StrictHostKeyChecking=no Administrator@127.0.0.1:"Documents/${winout#C:/Users/Administrator/Documents/}" "$lout"

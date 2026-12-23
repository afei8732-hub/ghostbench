#!/bin/bash
# usage: tools/winpush.sh <local> <win-abs-path(backslash or slash)>
set -e
local_f="$1"; win_f="$2"
base=$(basename "$local_f")
scp -P 12223 -o StrictHostKeyChecking=no "$local_f" "Administrator@127.0.0.1:$base"
tmp=$(mktemp /tmp/wpush.XXXX.ps1)
win_unix="${win_f//\\//}"
cat > "$tmp" <<PS1
\$dst = '$win_unix'
New-Item -ItemType Directory -Force -Path (Split-Path \$dst) | Out-Null
Move-Item -Force -Path (Join-Path \$env:USERPROFILE '$base') -Destination \$dst
(Get-Item \$dst).Length
PS1
tools/winrun.sh "$tmp" 60
rm -f "$tmp"

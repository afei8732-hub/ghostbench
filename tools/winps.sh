#!/bin/bash
# usage: winps.sh <local.ps1>   -- runs a UTF-8 ps1 file on win via SSH tunnel 12223
set -e
SRC="$1"
OUT="${2:-C:\\Users\\Administrator\\_ff_run.ps1}"
b64=$(iconv -f UTF-8 -t UTF-16LE "$SRC" | base64 -w0)
timeout 600 /root/magpie-sync3-tools/winps.sh "\$b=[Convert]::FromBase64String('$b64'); [IO.File]::WriteAllBytes('$OUT',\$b); powershell -NoProfile -ExecutionPolicy Bypass -File $OUT"

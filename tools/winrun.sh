#!/bin/bash
# usage: winrun.sh <local.ps1> [timeout]
f="$1"; t="${2:-300}"
b64=$(iconv -f UTF-8 -t UTF-16LE "$f" | base64 -w0)
timeout "$t" ssh -o BatchMode=yes -o ConnectTimeout=20 -p 12223 Administrator@127.0.0.1 \
  "powershell -NoProfile -EncodedCommand $b64" 2>/dev/null \
  | tr -d '\r' | grep -avE '^#|<Obj|^<Objs|PI-[0-9]' | sed '/^$/d'
exit 0

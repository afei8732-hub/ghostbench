#!/bin/bash
# usage: push.sh <localfile> <windir-or-file> [name]
set -e
L="$1"; D="$2"
B=$(base64 -w0 "$L")
N=$(basename "$L")
TGT="$D/$N"
if [[ -f "$D" ]]; then TGT="$D"; fi
if [[ -n "$3" ]]; then TGT="$D/$3"; fi
PS=$(mktemp /tmp/pushXXXX.ps1)
{
  echo "\$ErrorActionPreference='Stop'"
  echo "[IO.File]::WriteAllBytes('$(echo $TGT | sed 's/\//\\\\/g')', [Convert]::FromBase64String('$B'))"
  echo "\"wrote $(wc -c <"$L") -> $TGT\""
} > "$PS"
/root/hackathons/learn-specs-r3/tools/winrun.sh "$PS" 120
rm -f "$PS"

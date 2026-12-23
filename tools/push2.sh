#!/bin/bash
# usage: push2.sh <localfile> <win_abs_dest>
set -e
L="$1"; D="$2"
python3 - "$L" "$D" <<'PY'
import base64,sys,subprocess
src,dst=sys.argv[1],sys.argv[2]
b=base64.b64encode(open(src,'rb').read()).decode()
ps=("$ErrorActionPreference='Stop'\n"
    "[IO.File]::WriteAllBytes('"+dst+"', [Convert]::FromBase64String('"+b+"'))\n"
    "'wrote ok'\n")
open('/tmp/_push.ps1','w').write(ps)
r=subprocess.run(['/root/hackathons/learn-specs-r3/tools/winrun.sh','/tmp/_push.ps1','180'],capture_output=True,text=True)
print(r.stdout[-2000:]); print(r.stderr[-2000:])
PY
rm -f /tmp/_push.ps1

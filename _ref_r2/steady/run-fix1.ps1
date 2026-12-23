$ErrorActionPreference = 'Continue'
Set-Location 'C:\Users\Administrator\Documents\Steady'
$env:ANTHROPIC_BASE_URL = 'http://127.0.0.1:3425'
$env:ANTHROPIC_AUTH_TOKEN = 'magpie'
$prompt = @'
You are debugging a Lens Studio SPECS project in this folder. Do NOT invoke any skills and do NOT rebuild the scene. Use the lens-studio MCP tools directly.

1. Call RecompileTypeScriptTool.
2. Read the compiler/logger output and list every TypeScript error with file and line.
3. Fix errors in Assets/Scripts/*.ts with Edit, then recompile again. Repeat until the compile is clean.
4. Report: compile status, each error fixed, and the current preview target. If preview is not running, start Interactive Preview on SPECS 27 and report what the preview shows.
Be concise.
'@
& claude -p --permission-mode bypassPermissions --model 'auto/gemini-4-neon' $prompt *> 'fix1.log'
"EXIT=$LASTEXITCODE" | Out-File -FilePath 'fix1.done' -Encoding ascii

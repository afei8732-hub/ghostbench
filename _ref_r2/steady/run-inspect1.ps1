$ErrorActionPreference = 'Continue'
Set-Location 'C:\Users\Administrator\Documents\Steady'
$env:ANTHROPIC_BASE_URL = 'http://127.0.0.1:3425'
$env:ANTHROPIC_AUTH_TOKEN = 'magpie'
$prompt = @'
Do not invoke skills. Use the lens-studio MCP tools only.

Call mcp__lens-studio__QueryRuntimeSceneTool (or the scene-graphql equivalent) and report, in a compact table:
- every SceneObject name under the "Steady" root and under "Camera Object"
- each object's local position and world position, and its parent
- the Camera's world position/rotation and the Preview camera pose if available
Also report the current Preview panel target and whether the preview is running.
Do not modify anything.
'@
& claude -p --permission-mode bypassPermissions --model 'auto/gemini-4-neon' $prompt *> 'inspect1.log'
"EXIT=$LASTEXITCODE" | Out-File -FilePath 'inspect1.done' -Encoding ascii
